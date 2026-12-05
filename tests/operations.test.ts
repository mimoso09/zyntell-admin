import { test } from "node:test";
import assert from "node:assert/strict";
import { ACTOR, freshDb, makeClient, setMxNow } from "./helpers";
import { addExpense, addRecurring, listExpenses, materializeRecurring, monthlyFixedCost, upcomingRenewals, updateRecurring, getRecurring } from "../src/lib/expenses";
import { setSetting } from "../src/lib/settings";
import { createProspect, getProspect, markLost, reopenProspect, winProspect, dueFollowUps } from "../src/lib/prospects";
import { listCharges } from "../src/lib/billing";
import { getClient } from "../src/lib/clients";
import { getPlanByCode } from "../src/lib/plans";
import { applyIngest, botByToken, clientUsage, createBot, markSilentBots, parseIngest, revokeBot, rotateBotToken, getBot } from "../src/lib/bots";
import { nowMs } from "../src/lib/time";
import { collectionMessage, whatsappLink } from "../src/lib/collection-message";

test("gastos: en dólares se guardan también en pesos con el tipo de cambio del día", () => {
  const db = freshDb();
  setMxNow("2026-12-05");
  setSetting(db, "usdMxnRateMilli", 18_250);
  const r = addExpense(db, ACTOR, { clientId: null, category: "ia", concept: "Créditos de IA", spentOn: "2026-12-04", amountCents: 2_000, currency: "USD" });
  assert.ok(r.ok);
  setSetting(db, "usdMxnRateMilli", 20_000);
  const e = listExpenses(db)[0];
  assert.equal(e.mxn_cents, 36_500, "20 USD × 18.25; no cambia si luego cambia el dólar");
  assert.equal(addExpense(db, ACTOR, { clientId: null, category: "ia", concept: "Futuro", spentOn: "2026-12-06", amountCents: 100, currency: "MXN" }).ok, false);
});

test("gastos fijos: se registran al llegar su fecha, se ponen al día y no se duplican", () => {
  const db = freshDb();
  setMxNow("2027-02-10");
  const vps = addRecurring(db, ACTOR, { clientId: null, category: "infraestructura", concept: "VPS", amountCents: 38_200, currency: "MXN", every: "mensual", nextDate: "2026-12-01" });
  const dom = addRecurring(db, ACTOR, { clientId: null, category: "dominio_correo", concept: "Dominio", amountCents: 61_300, currency: "MXN", every: "anual", nextDate: "2027-05-01" });
  assert.ok(vps.ok && dom.ok);
  assert.equal(materializeRecurring(db, "2027-02-10"), 3, "dic, ene y feb");
  assert.equal(materializeRecurring(db, "2027-02-10"), 0);
  assert.equal(getRecurring(db, vps.id)!.next_date, "2027-03-01");
  assert.deepEqual(listExpenses(db).map((e) => e.spent_on), ["2027-02-01", "2027-01-01", "2026-12-01"]);
  assert.deepEqual(upcomingRenewals(db, 15, "2027-04-16").map((r) => r.concept), ["Dominio"]);
  assert.deepEqual(upcomingRenewals(db, 15, "2027-04-15"), []);
  assert.equal(monthlyFixedCost(db), 38_200 + Math.round(61_300 / 12));
  assert.ok(updateRecurring(db, ACTOR, vps.id, { clientId: null, category: "infraestructura", concept: "VPS", amountCents: 38_200, currency: "MXN", every: "mensual", nextDate: "2027-03-01", active: false }).ok);
  assert.equal(materializeRecurring(db, "2027-06-01"), 1, "pausado no genera; el dominio sí (mayo)");
});

test("prospectos: ganado pasa a cliente con sus datos y la implementación en 50/50", () => {
  const db = freshDb();
  setMxNow("2026-12-08 13:00");
  const prof = getPlanByCode(db, "profesional")!;
  const p = createProspect(db, ACTOR, {
    businessName: "Centro de Solidaridad", contactName: "Dra. Pérez", contactPhone: "477 123 4567", planId: prof.id,
    quotedMonthlyCents: 149_900, quotedImplementationCents: 249_900, nextStep: "Demo", nextStepOn: "2026-12-08",
  });
  assert.ok(p.ok);
  assert.equal(dueFollowUps(db, "2026-12-08").length, 1);
  const w = winProspect(db, ACTOR, p.id, {
    planId: prof.id, monthlyCents: 149_900, implementationCents: 249_900, split: "mitad", firstDue: "2026-12-10",
    freeFirstMonth: false, termMonths: 6, billingDay: 5, graceDays: 10,
  });
  assert.ok(w.ok);
  const c = getClient(db, w.clientId)!;
  assert.equal(c.name, "Centro de Solidaridad");
  assert.equal(c.contact_phone, "477 123 4567");
  assert.equal(c.status, "implementacion");
  assert.equal(c.prospect_id, p.id);
  const ch = listCharges(db, { clientId: w.clientId });
  assert.deepEqual(ch.map((x) => [x.amount_cents, x.due_date]).sort(), [[124_950, null], [124_950, "2026-12-10"]].sort());
  assert.equal(getProspect(db, p.id)!.status, "ganado");
  assert.equal(dueFollowUps(db, "2026-12-08").length, 0);
  assert.equal(winProspect(db, ACTOR, p.id, { planId: prof.id, monthlyCents: 1, implementationCents: 0, split: "ninguno", firstDue: "", freeFirstMonth: false, termMonths: null, billingDay: 5, graceDays: 10 }).ok, false);
});

test("prospectos: perdido pide motivo y se puede reabrir; si falla el alta del cliente no queda nada a medias", () => {
  const db = freshDb();
  setMxNow("2026-12-08");
  const p = createProspect(db, ACTOR, { businessName: "Dental Sur", planId: null, quotedMonthlyCents: null, quotedImplementationCents: null });
  assert.ok(p.ok);
  assert.equal(markLost(db, ACTOR, p.id, "").ok, false);
  assert.ok(markLost(db, ACTOR, p.id, "Precio").ok);
  assert.ok(reopenProspect(db, ACTOR, p.id).ok);
  const basic = getPlanByCode(db, "basico")!;
  const bad = winProspect(db, ACTOR, p.id, { planId: basic.id, monthlyCents: 69_900, implementationCents: 119_900, split: "uno", firstDue: "2026-12-10", freeFirstMonth: false, termMonths: null, billingDay: 31, graceDays: 10 });
  assert.equal(bad.ok, false);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM clients").get() as { n: number }).n, 0);
  assert.equal(getProspect(db, p.id)!.status, "cotizado");
});

test("bots: el reporte solo acepta números conocidos (nunca datos de pacientes)", () => {
  setMxNow("2026-12-05 10:00");
  const now = nowMs();
  assert.ok(parseIngest({ status: "ok", version: "1.4.0", usage: { period: "2026-12", conversations: 10 } }, now).ok);
  assert.ok(parseIngest({ usage: { period: "2026-11", conversations: 10 } }, now).ok, "mes anterior permitido");
  for (const bad of [
    { usage: { period: "2026-12", conversations: 10, paciente: "Juan" } },
    { telefono: "4771234567" },
    { usage: { period: "2026-10", conversations: 1 } },
    { usage: { period: "2026-12", conversations: -1 } },
    { usage: { period: "2026-12", conversations: 1.5 } },
    { events: [{ kind: "error", code: "Falló con Juan Pérez" }] },
    { events: [{ kind: "error", code: "HULI_TIMEOUT", detalle: "x" }] },
    [],
    null,
  ]) {
    assert.equal(parseIngest(bad, now).ok, false, JSON.stringify(bad));
  }
});

test("bots: llave de un solo uso visible, conteos nunca bajan, sin señal tras 10 min", () => {
  const db = freshDb();
  setMxNow("2026-12-05 10:00");
  const id = makeClient(db, { serviceStart: "2026-12-01" }, "activo");
  const b = createBot(db, ACTOR, id, "WhatsApp principal");
  assert.ok(b.ok);
  assert.match(b.token, /^zad_bot_[\w-]{43}$/);
  assert.equal(botByToken(db, b.token)!.id, b.id);
  assert.equal(botByToken(db, "zad_bot_otro"), undefined);
  const stored = db.prepare("SELECT token_hash FROM bots WHERE id = ?").get(b.id) as { token_hash: string };
  assert.ok(!stored.token_hash.includes(b.token), "solo se guarda el hash");

  const p1 = parseIngest({ usage: { period: "2026-12", conversations: 50, appointments_created: 7 } });
  assert.ok(p1.ok);
  assert.deepEqual(applyIngest(db, b.id, p1.value), { recovered: false });
  const p2 = parseIngest({ usage: { period: "2026-12", conversations: 20, appointments_created: 9 } });
  assert.ok(p2.ok);
  applyIngest(db, b.id, p2.value);
  const u = clientUsage(db, id, "2026-12");
  assert.equal(u.conversations, 50, "un reinicio que manda menos no borra lo contado");
  assert.equal(u.appointments_created, 9);

  setMxNow("2026-12-05 10:09");
  assert.deepEqual(markSilentBots(db, 10), []);
  setMxNow("2026-12-05 10:11");
  assert.deepEqual(markSilentBots(db, 10), [b.id]);
  assert.equal(getBot(db, b.id)!.online_state, "sin_senal");
  const hb = parseIngest({ status: "ok" });
  assert.ok(hb.ok);
  assert.deepEqual(applyIngest(db, b.id, hb.value), { recovered: true });

  const r = rotateBotToken(db, ACTOR, b.id);
  assert.ok(r.ok);
  assert.equal(botByToken(db, b.token), undefined, "la llave anterior deja de servir");
  assert.equal(botByToken(db, r.token)!.id, b.id);
  assert.ok(revokeBot(db, ACTOR, b.id).ok);
  assert.equal(botByToken(db, r.token), undefined);
});

test("mensaje de cobro: incluye vencidos y próximos, total y datos de pago; liga de WhatsApp", () => {
  const db = freshDb();
  setMxNow("2027-01-08");
  const id = makeClient(db, { serviceStart: "2027-01-01", contactName: "Laura Méndez" }, "activo");
  db.prepare(`INSERT INTO charges (client_id, kind, concept, period, amount_cents, due_date, created_at) VALUES
    (?, 'mensualidad', 'Mensualidad de enero de 2027', '2027-01', 169900, '2027-01-05', 'x'),
    (?, 'otro', 'Ajuste extra', NULL, 50000, '2027-01-15', 'x'),
    (?, 'otro', 'Algo lejano', NULL, 50000, '2027-03-15', 'x')`).run(id, id, id);
  const text = collectionMessage({
    clientName: "Clínica de prueba", contactName: "Laura Méndez", charges: listCharges(db, { clientId: id }), today: "2027-01-08",
    settings: { companyName: "Zyntell", companyWhatsapp: "479 135 9611", paymentInstructions: "Transferencia a la CLABE 000000000000000000" },
  })!;
  assert.match(text, /^Hola, Laura\./);
  assert.match(text, /saldo pendiente/);
  assert.match(text, /Mensualidad de enero de 2027: \$1,699\.00, venció el 5 de enero de 2027/);
  assert.match(text, /Ajuste extra: \$500\.00, vence el 15 de enero de 2027/);
  assert.doesNotMatch(text, /Algo lejano/);
  assert.match(text, /Total: \$2,199\.00/);
  assert.match(text, /CLABE/);
  assert.equal(whatsappLink("477 123 4567", "hola"), "https://wa.me/524771234567?text=hola");
  assert.equal(whatsappLink("+52 1 477 123 4567", "a b"), "https://wa.me/524771234567?text=a%20b");
  assert.equal(whatsappLink("123", "x"), null);
});
