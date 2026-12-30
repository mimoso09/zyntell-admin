import { test } from "node:test";
import assert from "node:assert/strict";
import { ACTOR, freshDb, makeClient, setMxNow } from "./helpers";
import { flushTelegram, isDaytimeMx, listOpenAlerts, syncAlerts, telegramText, unseenCount, markAllSeen, type TelegramSend } from "../src/lib/alerts";
import { ensureMonthlyCharges, listCharges, recordPayment } from "../src/lib/billing";
import { applyIngest, createBot, listBotEvents, markSilentBots, parseIngest, revokeBot } from "../src/lib/bots";
import { createProspect } from "../src/lib/prospects";
import { seedIfEmpty } from "../src/lib/seed";
import { overview, profitByClient } from "../src/lib/finance";
import { materializeRecurring } from "../src/lib/expenses";
import { todayMx } from "../src/lib/time";

const kinds = (db: ReturnType<typeof freshDb>) => listOpenAlerts(db).map((a) => a.kind).sort();

test("avisos de cobro: por vencer → hoy → vencido → pasó la tolerancia; se cierran al pagar", () => {
  const db = freshDb();
  setMxNow("2027-01-02 09:00");
  const id = makeClient(db, { serviceStart: "2027-01-01", graceDays: 10 }, "activo");
  ensureMonthlyCharges(db, todayMx());
  syncAlerts(db);
  assert.deepEqual(kinds(db), ["cobro_por_vencer"]);
  assert.match(listOpenAlerts(db)[0].title, /vence en 3 días/);
  setMxNow("2027-01-05 09:00");
  syncAlerts(db);
  assert.deepEqual(kinds(db), ["cobro_hoy"]);
  setMxNow("2027-01-08 09:00");
  syncAlerts(db);
  assert.deepEqual(kinds(db), ["cobro_vencido"]);
  assert.match(listOpenAlerts(db)[0].title, /hace 3 días/);
  setMxNow("2027-01-09 09:00");
  syncAlerts(db);
  assert.match(listOpenAlerts(db)[0].title, /hace 4 días/, "el texto se actualiza sin abrir otro");
  setMxNow("2027-01-16 09:00");
  syncAlerts(db);
  assert.deepEqual(kinds(db), ["cobro_tolerancia"]);
  assert.equal(listOpenAlerts(db)[0].severity, "urgente");
  const c = listCharges(db, { clientId: id })[0];
  assert.ok(recordPayment(db, ACTOR, { chargeId: c.id, amountCents: c.amount_cents, paidOn: "2027-01-16", method: "transferencia" }).ok);
  syncAlerts(db);
  assert.deepEqual(kinds(db), []);
});

test("avisos de bot: sin señal (urgente) y «volvió» solo si se avisó la caída", async () => {
  const db = freshDb();
  setMxNow("2026-12-05 10:00");
  const id = makeClient(db, { serviceStart: "2026-12-01" }, "activo");
  const b = createBot(db, ACTOR, id, "WhatsApp principal");
  assert.ok(b.ok);
  const hb = parseIngest({ status: "ok" });
  assert.ok(hb.ok);
  applyIngest(db, b.id, hb.value);
  setMxNow("2026-12-05 10:15");
  markSilentBots(db, 10);
  syncAlerts(db);
  assert.deepEqual(kinds(db), ["bot_sin_senal"]);
  const sent: string[] = [];
  const fake: TelegramSend = async (_cfg, text) => { sent.push(text); return { ok: true }; };
  const cfg = { token: "t", chatId: "c", publicUrl: "https://admin.zyntell.com.mx" };
  assert.equal(await flushTelegram(db, cfg, fake), 1);
  assert.match(sent[0], /🔴 <b>Sin señal del bot de Clínica de prueba<\/b>/);
  assert.match(sent[0], /href="https:\/\/admin\.zyntell\.com\.mx\/clientes\/\d+\?tab=bots"/);
  assert.equal(await flushTelegram(db, cfg, fake), 0, "no se repite");

  setMxNow("2026-12-05 10:30");
  applyIngest(db, b.id, hb.value);
  syncAlerts(db);
  assert.deepEqual(kinds(db), []);
  assert.equal(await flushTelegram(db, cfg, fake), 1);
  assert.match(sent[1], /🟢 <b>Volvió la señal del bot de Clínica de prueba<\/b>/);
});

/** Bot conectado y con señal, un Telegram falso y atajos para reportar. */
function botSetup() {
  const db = freshDb();
  setMxNow("2027-01-12 02:00"); // de madrugada: los urgentes salen igual
  const clientId = makeClient(db, { serviceStart: "2027-01-12" }, "activo");
  const b = createBot(db, ACTOR, clientId, "WhatsApp principal");
  assert.ok(b.ok);
  const sent: string[] = [];
  const cfg = { token: "t", chatId: "c", publicUrl: "https://admin.zyntell.com.mx" };
  return {
    db, clientId, botId: b.id, sent,
    /** Lo que pasa cada minuto: llega el reporte y corre el proceso de tareas. */
    async report(at: string, body: object = { status: "ok" }) {
      setMxNow(at);
      const p = parseIngest(body);
      assert.ok(p.ok);
      applyIngest(db, b.id, p.value);
      await this.tick();
    },
    async tick() {
      markSilentBots(db, 10);
      syncAlerts(db);
      await flushTelegram(db, cfg, async (_c, text) => { sent.push(text); return { ok: true }; });
    },
  };
}
const fault = (code: string) => ({ status: "ok", events: [{ kind: code.endsWith("_OK") ? "aviso" : "error", code }] });

test("la IA falla: un solo aviso urgente aunque cambie el motivo o el bot reinicie, y otro al recuperarse", async () => {
  const s = botSetup();
  await s.report("2027-01-12 02:00", fault("IA_OK"));
  assert.equal(listBotEvents(s.db, s.botId).filter((e) => e.detail === "IA_OK").length, 0, "un OK sin falla no se guarda");
  await s.report("2027-01-12 02:01", fault("IA_FALLA_SERVICIO"));
  assert.deepEqual(kinds(s.db), ["bot_ia"]);
  assert.equal(s.sent.length, 1);
  assert.match(s.sent[0], /^🔴 <b>La IA del bot de Clínica de prueba está fallando<\/b>\nAnthropic no responde/);
  assert.match(s.sent[0], /\/clientes\/\d+\?tab=bots/);
  await s.report("2027-01-12 02:02", fault("IA_FALLA_SERVICIO"));
  await s.report("2027-01-12 02:03", fault("IA_FALLA_SALDO"));
  assert.equal(s.sent.length, 1, "no se repite");
  assert.match(listOpenAlerts(s.db)[0].body!, /falta de saldo/, "el motivo sí se actualiza en el panel");
  await s.report("2027-01-12 05:03", fault("IA_OK"));
  assert.deepEqual(kinds(s.db), []);
  assert.equal(s.sent.length, 2);
  assert.match(s.sent[1], /^🟢 <b>La IA del bot de Clínica de prueba ya contesta<\/b>\nLa falla duró unos 3 h/, "también de madrugada");
  await s.report("2027-01-12 05:04", fault("IA_FALLA"));
  assert.equal(s.sent.length, 3, "una falla nueva sí avisa otra vez");
});

test("WhatsApp rechaza los envíos: aviso con la causa; un código desconocido usa el texto general", async () => {
  const s = botSetup();
  await s.report("2027-01-12 02:01", fault("ENVIO_FALLA_PAGO"));
  assert.match(s.sent[0], /^🔴 <b>WhatsApp no deja enviar al bot de Clínica de prueba<\/b>\n.*problema de pago/);
  await s.report("2027-01-12 02:02", fault("ENVIO_FALLA_ALGO_NUEVO"));
  assert.match(listOpenAlerts(s.db)[0].body!, /^Varios mensajes seguidos no salieron/);
  await s.report("2027-01-12 02:03", fault("IA_FALLA_LLAVE"));
  assert.deepEqual(kinds(s.db), ["bot_envio", "bot_ia"], "son avisos separados");
});

test("bot pausado: avisa a los 5 min seguidos, no por un reinicio ni si el cliente está suspendido", async () => {
  const s = botSetup();
  const down = { status: "degradado" };
  await s.report("2027-01-12 02:00", down);
  await s.report("2027-01-12 02:03", down);
  await s.report("2027-01-12 02:04");
  await s.report("2027-01-12 02:05", down);
  await s.report("2027-01-12 02:09", down);
  assert.equal(s.sent.length, 0, "dos ratos cortos no suman");
  await s.report("2027-01-12 02:10", down);
  await s.report("2027-01-12 02:11", down);
  assert.equal(s.sent.length, 1);
  assert.match(s.sent[0], /^🔴 <b>El bot de Clínica de prueba está encendido, pero no atiende<\/b>/);
  // Suspender al cliente cierra el aviso, sin decir que se recuperó.
  s.db.prepare("UPDATE clients SET status = 'suspendido' WHERE id = ?").run(s.clientId);
  await s.report("2027-01-12 10:00", down);
  assert.deepEqual(kinds(s.db), []);
  assert.equal(s.sent.length, 1);
  s.db.prepare("UPDATE clients SET status = 'activo' WHERE id = ?").run(s.clientId);
  assert.equal(listOpenAlerts(s.db).length, 0);
});

test("bot pausado que se arregla avisa en verde; si se apaga o se desconecta, no dice que se recuperó", async () => {
  const s = botSetup();
  await s.report("2027-01-12 10:00", { status: "degradado" });
  await s.report("2027-01-12 10:05", { status: "degradado" });
  await s.report("2027-01-12 10:20");
  assert.equal(s.sent.length, 2);
  assert.match(s.sent[1], /^🟢 <b>El bot de Clínica de prueba ya está atendiendo<\/b>\nLa falla duró unos 15 min/);

  await s.report("2027-01-12 11:00", fault("IA_FALLA"));
  assert.equal(s.sent.length, 3);
  setMxNow("2027-01-12 11:11");
  await s.tick();
  assert.deepEqual(kinds(s.db), ["bot_ia", "bot_sin_senal"], "la falla sigue abierta aunque se apague");
  assert.equal(s.sent.length, 4);
  assert.ok(revokeBot(s.db, ACTOR, s.botId).ok);
  await s.tick();
  assert.deepEqual(kinds(s.db), []);
  assert.equal(s.sent.length, 4, "desconectarlo del panel cierra los avisos sin decir que volvió");
});

test("Telegram: avisos no urgentes esperan al día; errores se reintentan 3 veces sin guardar la llave", async () => {
  const db = freshDb();
  setMxNow("2026-12-07 23:30");
  assert.equal(isDaytimeMx(), false);
  createProspect(db, ACTOR, { businessName: "Centro", planId: null, quotedMonthlyCents: null, quotedImplementationCents: null, nextStep: "Demo de Medicina", nextStepOn: "2026-12-08" });
  syncAlerts(db);
  assert.deepEqual(kinds(db), ["prospecto"]);
  assert.match(listOpenAlerts(db)[0].title, /^Mañana: Demo de Medicina/);
  let calls = 0;
  const failing: TelegramSend = async () => { calls++; return { ok: false, error: "HTTP 401: Unauthorized" }; };
  const cfg = { token: "123:SECRETO", chatId: "c", publicUrl: "https://x" };
  assert.equal(await flushTelegram(db, cfg, failing), 0);
  assert.equal(calls, 0, "de noche no manda avisos informativos");
  setMxNow("2026-12-08 08:05");
  syncAlerts(db);
  for (let i = 0; i < 5; i++) await flushTelegram(db, cfg, failing);
  assert.equal(calls, 3, "el de «mañana» ya se cerró (no se manda); el de «hoy» se intenta 3 veces y para");
  const row = db.prepare("SELECT telegram_error FROM alerts WHERE telegram_error IS NOT NULL LIMIT 1").get() as { telegram_error: string };
  assert.ok(!row.telegram_error.includes("SECRETO"));
  assert.equal(telegramText({ severity: "aviso", kind: "x", title: "<b>&", body: null, href: null }, ""), "🟡 <b>&lt;b&gt;&amp;</b>");
});

test("campana: cuenta avisos abiertos sin ver", () => {
  const db = freshDb();
  setMxNow("2026-12-08 09:00");
  createProspect(db, ACTOR, { businessName: "Centro", planId: null, quotedMonthlyCents: null, quotedImplementationCents: null, nextStep: "Demo", nextStepOn: "2026-12-08" });
  syncAlerts(db);
  assert.deepEqual(unseenCount(db), { total: 1, urgent: 0 });
  markAllSeen(db);
  assert.deepEqual(unseenCount(db), { total: 0, urgent: 0 });
});

test("datos iniciales: Pro Pigment Luxxe, Centro de Solidaridad y gastos fijos, una sola vez", () => {
  const db = freshDb();
  setMxNow("2026-12-05 21:00");
  assert.equal(seedIfEmpty(db), true);
  assert.equal(seedIfEmpty(db), false);
  const clients = db.prepare("SELECT name, status, monthly_cents, free_first_month, term_months FROM clients").all();
  assert.deepEqual(clients, [{ name: "Pro Pigment Luxxe", status: "implementacion", monthly_cents: 169_900, free_first_month: 1, term_months: 3 }]);
  const ppl = (db.prepare("SELECT id FROM clients").get() as { id: number }).id;
  const ch = listCharges(db, { clientId: ppl }).map((c) => [c.concept.split(" — ")[1]?.slice(0, 11), c.amount_cents, c.paid_cents, c.due_date, c.due_note]);
  assert.deepEqual(ch.sort(), [["anticipo (5", 193_500, 193_500, "2026-12-05", null], ["liquidación", 193_500, 0, null, "Al entregar"]].sort());
  assert.equal(materializeRecurring(db), 2, "VPS y EasyPanel de diciembre");
  const o = overview(db);
  assert.equal(o.collected, 193_500);
  assert.equal(o.undated, 193_500, "la liquidación «al entregar» aparece aparte");
  assert.equal(o.overdue, 0);
  assert.equal(o.mrr, 0, "aún en implementación: no suma al ingreso fijo");
  assert.equal(o.implementingClients, 1);
  assert.equal(o.openProspects, 1);
  assert.equal(o.expenses, 38_200 + Math.round(1_397 * 18));
  const pc = profitByClient(db, "2026-12", "2026-12");
  assert.equal(pc[0].name, "Pro Pigment Luxxe");
  assert.equal(pc[0].income, 193_500);
  assert.equal(pc[0].owed, 193_500);
  syncAlerts(db);
  assert.deepEqual(kinds(db), [], "nada urgente el 5 de diciembre");
  setMxNow("2026-12-07 10:00");
  syncAlerts(db);
  assert.deepEqual(kinds(db), ["prospecto"], "un día antes de la demo del Centro");
});
