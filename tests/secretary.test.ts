/** Secretaria de Telegram: a quién contesta, qué dice y qué nunca manda. */
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { addCharge, ensureMonthlyCharges, nextMonthly, recordPayment } from "../src/lib/billing";
import { applyIngest, createBot, parseIngest } from "../src/lib/bots";
import { getClient } from "../src/lib/clients";
import { addExpense } from "../src/lib/expenses";
import { createProspect } from "../src/lib/prospects";
import { askProblem, askWith, businessSummary, runCommand, type Ask, type Turn } from "../src/lib/secretary";
import { calledByName, splitText, TelegramError, TelegramInbox, type TelegramApi, type TgMessage } from "../src/lib/telegram-inbox";
import { nowMs, todayMx } from "../src/lib/time";
import { ACTOR, freshDb, makeClient, setMxNow } from "./helpers";

function business() {
  const db = freshDb();
  setMxNow("2026-12-30 10:00");
  const lux = makeClient(db, {
    name: "Pro Pigment Luxxe", serviceStart: "2027-01-01", freeFirstMonth: true,
    contactName: "Dueña Secreta", contactPhone: "4771234567", contactEmail: "privado@example.com", notes: "nota interna",
  }, "activo");
  const late = makeClient(db, { name: "Dental Sur", serviceStart: "2026-11-01", graceDays: 10 }, "activo");
  makeClient(db, { name: "Nuevo SA" });
  ensureMonthlyCharges(db, todayMx());
  const c = addCharge(db, ACTOR, { clientId: lux, kind: "implementacion", concept: "Implementación (2 de 2)", amountCents: 193_500, dueDate: null, dueNote: "al entregar" });
  assert.ok(c.ok);
  const nov = db.prepare("SELECT id FROM charges WHERE client_id = ? AND period = '2026-11'").get(late) as { id: number };
  assert.ok(recordPayment(db, ACTOR, { chargeId: nov.id, amountCents: 169_900, paidOn: "2026-12-02", method: "transferencia" }).ok);
  assert.ok(addExpense(db, ACTOR, { clientId: null, category: "infraestructura", concept: "Servidor", amountCents: 20_000, currency: "MXN", spentOn: "2026-12-10" }).ok);
  assert.ok(createProspect(db, ACTOR, { businessName: "Óptica Norte", planId: null, quotedMonthlyCents: 200_000, quotedImplementationCents: null, contactPhone: "4779998888", nextStep: "Mandar cotización", nextStepOn: "2027-01-02" }).ok);
  const b = createBot(db, ACTOR, lux, "WhatsApp principal");
  assert.ok(b.ok);
  const p = parseIngest({ status: "ok", usage: { period: "2026-12", conversations: 120, messages_in: 900, messages_out: 950, appointments_created: 14, ai_cost_usd_micros: 1_230_000 } });
  assert.ok(p.ok);
  applyIngest(db, b.id, p.value);
  return { db, lux, late, botId: b.id };
}

test("siguiente mensualidad: salta el mes gratis y las ya generadas; nada si no está activo", () => {
  const { db, lux, late } = business();
  assert.deepEqual(nextMonthly(db, getClient(db, lux)!), { period: "2027-02", dueDate: "2027-02-05", amountCents: 169_900 });
  assert.deepEqual(nextMonthly(db, getClient(db, late)!)?.period, "2027-02", "enero ya se generó (faltan menos de 10 días)");
  db.prepare("UPDATE clients SET status = 'suspendido' WHERE id = ?").run(late);
  assert.equal(nextMonthly(db, getClient(db, late)!), null);
  db.prepare("UPDATE clients SET status = 'activo', ended_on = '2027-01-31' WHERE id = ?").run(late);
  assert.equal(nextMonthly(db, getClient(db, late)!), null);
});

test("comandos: uso, cobros, vencidos y bots salen de la base, sin IA", () => {
  const { db, botId } = business();
  assert.equal(runCommand(db, "uso"), [
    "Uso de diciembre de 2026",
    "• Dental Sur: sin datos este mes",
    "• Pro Pigment Luxxe: 120 de 1,000 conversaciones (12 %), quedan 880",
    "• Nuevo SA: sin datos este mes",
  ].join("\n"));
  const cobros = runCommand(db, "cobros")!;
  assert.match(cobros, /^Por cobrar: \$5,333\.00\n• Dental Sur: Mensualidad de diciembre de 2026: \$1,699\.00, VENCIÓ el 5 de diciembre de 2026 \(hace 25 días\)\n• Dental Sur: Mensualidad de enero de 2027: \$1,699\.00, vence el 5 de enero de 2027 \(en 6 días\)\n• Pro Pigment Luxxe: Implementación \(2 de 2\): \$1,935\.00, sin fecha \(al entregar\)/);
  assert.match(cobros, /Siguientes mensualidades\n• Dental Sur: .*\n• Pro Pigment Luxxe: \$1,699\.00, vence el 5 de febrero de 2027 \(en 37 días\)$/);
  assert.equal(runCommand(db, "deben"), "Vencido: $1,699.00\n• Dental Sur: Mensualidad de diciembre de 2026: $1,699.00, VENCIÓ el 5 de diciembre de 2026 (hace 25 días)");
  assert.equal(runCommand(db, "bots"), "• Pro Pigment Luxxe («WhatsApp principal»): funcionando, último reporte hace un momento");
  const hb = parseIngest({ status: "ok", events: [{ kind: "error", code: "IA_FALLA" }] });
  assert.ok(hb.ok);
  applyIngest(db, botId, hb.value);
  assert.match(runCommand(db, "bots")!, /en línea, pero le está fallando la IA/);
  assert.match(runCommand(db, "ayuda")!, /Solo consulto/);
  assert.equal(runCommand(db, "borrar"), null);
  const empty = freshDb();
  for (const c of ["uso", "cobros", "deben", "bots"]) assert.ok(runCommand(empty, c));
  assert.ok(businessSummary(empty).includes("Ninguno."));
});

test("resumen para la IA: trae las cifras y nunca contactos, notas ni llaves", () => {
  const { db } = business();
  const s = businessSummary(db);
  for (const part of [
    "Hoy es 30 de diciembre de 2026", "vencido $1,699.00", "entró $1,699.00, se gastó $200.00, ganancia $1,499.00",
    "Siguiente mensualidad: febrero de 2027, $1,699.00, vence el 5 de febrero de 2027 (en 37 días)", "120 de 1,000 conversaciones (12 %)",
    "Citas: 14 agendadas", "Costo de IA: 1.23 USD", "Óptica Norte: sin plan, $2,000.00 al mes. Siguiente paso: Mandar cotización, 2 de enero de 2027 (en 3 días)",
    "2 de diciembre de 2026: $1,699.00, transferencia", "empiezan cuando se cambie a Activo",
  ]) assert.ok(s.includes(part), `falta: ${part}\n${s}`);
  for (const secret of ["4771234567", "4779998888", "Secreta", "privado@", "nota interna", "zad_bot_"]) assert.ok(!s.includes(secret), secret);
});

test("excedente: dice por cuánto se pasó y cuánto cuesta", () => {
  const { db, botId } = business();
  const p = parseIngest({ usage: { period: "2026-12", conversations: 1130 } });
  assert.ok(p.ok);
  applyIngest(db, botId, p.value);
  assert.match(runCommand(db, "uso")!, /1,130 de 1,000 conversaciones \(113 %\), se pasó por 130; excedente \$200\.00/);
});

// ── Telegram ─────────────────────────────────────────────────────────────────

const GROUP = -100;
const ME = { id: 900, username: "Zyntell_avisos_bot", first_name: "DON CLAUDIO 🗽" };
const MEMBER = 11, STRANGER = 66;

function telegram(over: { ask?: Ask | null; members?: Record<number, string>; me?: typeof ME } = {}) {
  const { db } = business();
  const sent: { chat_id: number; text: string; reply_parameters?: object; reply_markup?: object }[] = [];
  const asked: { q: string; history: Turn[] }[] = [];
  const logs: string[] = [];
  const members = over.members ?? { [MEMBER]: "member" };
  const api: TelegramApi = async (method, body) => {
    if (method === "getMe") return over.me ?? ME;
    if (method === "sendMessage") { sent.push(body as never); return {}; }
    if (method === "getChatMember") {
      const b = body as { chat_id: string; user_id: number };
      assert.equal(b.chat_id, String(GROUP));
      if (!members[b.user_id]) throw new TelegramError(400, "Bad Request: user not found");
      return { status: members[b.user_id] };
    }
    return true;
  };
  const ask: Ask | null = over.ask === undefined ? async (q, history) => { asked.push({ q, history }); return `R${asked.length}`; } : over.ask;
  const inbox = new TelegramInbox({ db, cfg: { token: "900:x", chatId: String(GROUP), publicUrl: "" }, api, ask, log: (l) => logs.push(l) });
  let id = 0;
  const msg = (m: Partial<TgMessage>): TgMessage => ({ message_id: ++id, date: nowMs() / 1000, chat: { id: MEMBER, type: "private" }, from: { id: MEMBER }, ...m });
  return { inbox, sent, asked, logs, members, dm: (text: string, m: Partial<TgMessage> = {}) => inbox.handle(msg({ text, ...m })),
    group: (text: string | undefined, m: Partial<TgMessage> = {}) => inbox.handle(msg({ text, chat: { id: GROUP, type: "group" }, ...m })) };
}

test("privado: solo contesta a quien está en el grupo, y deja de hacerlo si lo sacan", async () => {
  const t = telegram();
  await t.dm("¿Cuánto debe Dental Sur?");
  assert.deepEqual(t.sent.map((s) => [s.chat_id, s.text]), [[MEMBER, "R1"]]);
  for (const text of ["¿Quién debe?", "/deben", "/start"]) await t.dm(text, { from: { id: STRANGER }, chat: { id: STRANGER, type: "private" } });
  t.members[MEMBER] = "left";
  await t.dm("/deben");
  t.members[MEMBER] = "kicked";
  await t.dm("/deben");
  assert.equal(t.sent.length, 1);
  assert.equal(t.asked.length, 1);
  assert.equal(t.logs.filter((l) => l.includes("mensaje ignorado")).length, 5);
  assert.equal(t.logs.filter((l) => l.includes("HTTP 400: Bad Request: user not found")).length, 3);
  assert.ok(!/debe|11|66/.test(t.logs.join()), "el log no dice quién ni qué");
});

test("grupo: contesta a comandos, respuestas y menciones; a lo demás no; otro grupo no existe", async () => {
  const t = telegram();
  await t.group("buenos días");
  await t.group("oye", { reply_to_message: { from: { id: MEMBER }, text: "hola" } });
  await t.group("/uso@otro_bot");
  await t.group("/uso", { from: { id: 5, is_bot: true } });
  await t.group("/uso", { chat: { id: -999, type: "group" } });
  await t.group("/uso", { date: nowMs() / 1000 - 4000 });
  assert.equal(t.sent.length, 0);
  await t.group("/uso@zyntell_avisos_bot");
  assert.match(t.sent[0].text, /^Uso de diciembre/);
  assert.ok(t.sent[0].reply_parameters);
  await t.group("/pregunta@Zyntell_avisos_bot ¿quién debe?");
  await t.group("@Zyntell_avisos_bot ¿y cuánto?");
  assert.deepEqual(t.asked.map((a) => a.q), ["¿quién debe?", "¿y cuánto?"]);
  await t.group("/pregunta");
  assert.deepEqual(t.sent.at(-1)!.reply_markup, { force_reply: true, selective: true });
  await t.group("¿cuánto lleva?", { reply_to_message: { from: { id: ME.id }, text: "🔴 Sin señal del bot de Pro Pigment Luxxe" } });
  assert.match(t.asked.at(-1)!.q, /Sin señal del bot de Pro Pigment Luxxe»\n\n¿cuánto lleva\?$/);
  await t.group("/borrar");
  assert.match(t.sent.at(-1)!.text, /No conozco ese comando/);
  await t.group(undefined, { reply_to_message: { from: { id: ME.id } } });
  assert.match(t.sent.at(-1)!.text, /solo leo texto/);
});

test("por su nombre: distingue cuando le hablan a él de cuando hablan de él", () => {
  const to = [
    "ey claudio, tenemos deberes o cosas por hacer?", "Hola don claudio", "Don Claudio, ¿quién debe?", "claudio", "Claudio cuanto llevamos", "CLÁUDIO ¿quién debe?",
    "eyyy claudio cuanto nos deben", "holaaa don Claudio 🗽 ¿quién debe?", "Buenos días, don Claudio, ¿quién debe?", "que onda claudio como vamos", "qué rollo mi claudio",
    "a ver claudio dame el uso", "oye claudio... ¿quién debe?", "ándale pues claudio, dinos", "gracias don claudio", "mi buen claudio, ¿cómo vamos?",
    "¿Quién debe, don Claudio?", "cuanto nos deben claudio?", "hoy viene la clínica por su reporte, claudio 🙏", "Zyntell, ¿quién debe?", "Oye Zyntel quién debe",
  ];
  const about = [
    "el buen don claudio haciendo su chamba", "porque sacas al pobre claudio we", "ya probaste a don claudio?", "le voy a decir a Claudio, espérame", "no contesta claudio we",
    "que claudio te diga", "pregúntale algo we", "no contesta we", "Claudios hay muchos", "don Pepe, ¿vienes?", "el panel de Zyntell va bien", "¿ya le pagaron a Zyntell?",
    "Zyntellito qué onda", "zyntell.com.mx ya cargó", "hola, ¿comemos?", "buenos días", "ando haciendo algo, ahorita lo prueba", "",
  ];
  assert.deepEqual(to.filter((m) => !calledByName(m, "DON CLAUDIO 🗽")), []);
  assert.deepEqual(about.filter((m) => calledByName(m, "DON CLAUDIO 🗽")), []);
  assert.ok(calledByName("Leo, ¿quién debe?", "Don Leo") && !calledByName("don Pepe, ¿vienes?", "Don Leo"));
});

test("grupo sin privacidad: pasa el mensaje completo a la IA y lo demás no deja rastro", async () => {
  const t = telegram();
  for (const text of ["el buen don claudio haciendo su chamba", "pregúntale algo we", "no contesta we"]) await t.group(text);
  assert.equal(t.sent.length + t.asked.length + t.logs.length, 0);
  for (const text of ["ey claudio, tenemos deberes o cosas por hacer?", "Hola don claudio"]) await t.group(text);
  assert.deepEqual(t.asked.map((a) => a.q), ["ey claudio, tenemos deberes o cosas por hacer?", "Hola don claudio"]);
  await t.group("/ayuda");
  assert.match(t.sent.at(-1)!.text, /empieza con mi nombre \(«DON CLAUDIO 🗽, ¿quién debe\?»\)/);
  const n = t.sent.length;
  await t.group("Don Claudio, ¿quién debe?", { chat: { id: -999, type: "group" } });
  assert.equal(t.sent.length, n, "en otro grupo no contesta");
});

test("si le cambian el nombre en Telegram, en 10 minutos responde al nuevo", async () => {
  const me = { ...ME };
  const t = telegram({ me });
  await t.group("Claudio, ¿quién debe?");
  me.first_name = "🤖"; // sin letras: queda «Zyntell»
  setMxNow("2026-12-30 10:11");
  await t.group("Claudio, ¿quién debe?");
  assert.equal(t.asked.length, 1);
  await t.group("Zyntell, ¿quién debe?");
  assert.equal(t.asked.length, 2);
  me.first_name = "Lupita";
  setMxNow("2026-12-30 10:22");
  await t.group("Lupita, ¿quién debe?");
  assert.equal(t.asked.length, 3);
});

test("memoria: recuerda la plática del chat, con tope y 30 minutos", async () => {
  const t = telegram();
  await t.dm("uno");
  await t.dm("dos");
  assert.deepEqual(t.asked[1].history, [{ role: "user", content: "uno" }, { role: "assistant", content: "R1" }]);
  await t.group("/pregunta tres");
  assert.deepEqual(t.asked[2].history, [], "cada chat tiene la suya");
  for (let i = 0; i < 8; i++) await t.dm(`p${i}`);
  assert.equal(t.asked.at(-1)!.history.length, 10);
  assert.equal(t.asked.at(-1)!.history[0].role, "user");
  setMxNow("2026-12-30 10:31");
  await t.dm("otra");
  assert.deepEqual(t.asked.at(-1)!.history, []);
});

test("sin llave o con la IA fallando avisa y los comandos siguen", async () => {
  const off = telegram({ ask: null });
  await off.dm("¿quién debe?");
  assert.match(off.sent[0].text, /ANTHROPIC_API_KEY/);
  await off.dm("/deben");
  assert.match(off.sent[1].text, /^Vencido/);
  const bad = telegram({ ask: async () => { throw new Error("detalle con datos"); } });
  await bad.dm("¿quién debe?");
  assert.match(bad.sent[0].text, /se me trabó.*\nEstos sí funcionan/i);
  assert.ok(!bad.logs.join().includes("detalle"));
});

test("textos largos se parten por renglón sin perder nada", () => {
  const lines = Array.from({ length: 400 }, (_, i) => `renglón número ${i}`).join("\n");
  const parts = splitText(lines);
  assert.ok(parts.length > 1 && parts.every((p) => p.length <= 4000));
  assert.equal(parts.join("\n"), lines);
  assert.deepEqual(splitText("x".repeat(4500)).map((p) => p.length), [4000, 500]);
});

test("recepción: avanza el turno aunque un mensaje falle, reintenta si Telegram rechaza y para al apagar", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { db } = business();
  const stop = new AbortController();
  const offsets: number[] = [], logs: string[] = [], sent: string[] = [];
  const m = (update_id: number, text: string) => ({ update_id, message: { message_id: update_id, date: nowMs() / 1000, chat: { id: GROUP, type: "group" }, from: { id: MEMBER }, text } });
  const script: (() => unknown)[] = [
    () => { throw new TelegramError(409, "Conflict: terminated by other getUpdates request"); },
    () => { throw new TelegramError(409, "Conflict: terminated by other getUpdates request"); },
    () => [m(7, "/uso"), m(8, "/bots"), { update_id: 9 }],
    () => { stop.abort(); throw new Error("aborted"); },
  ];
  const api: TelegramApi = async (method, body) => {
    if (method === "getMe") return ME;
    if (method === "sendMessage") {
      const text = (body as { text: string }).text;
      if (text.startsWith("Uso")) throw new TelegramError(403, "Forbidden");
      sent.push(text);
      return {};
    }
    if (method === "getUpdates") { offsets.push((body as { offset: number }).offset); return script.shift()!(); }
    return true;
  };
  const done = new TelegramInbox({ db, cfg: { token: "900:x", chatId: String(GROUP), publicUrl: "" }, api, ask: null, log: (l) => logs.push(l), signal: stop.signal }).run();
  while (script.length) { await new Promise((r) => setImmediate(r)); t.mock.timers.tick(60_000); }
  await done;
  assert.deepEqual(offsets, [0, 0, 0, 10]);
  assert.equal(sent.length, 1);
  assert.deepEqual(logs, [
    "ERROR al recibir de telegram: HTTP 409: Conflict: terminated by other getUpdates request. Se sigue intentando.",
    "telegram: recepción restablecida", "ERROR al contestar en telegram: HTTP 403: Forbidden",
  ]);
});

// ── Claude ───────────────────────────────────────────────────────────────────

test("pregunta a Claude: manda el resumen y la plática; no acepta respuestas a medias", async () => {
  const { db } = business();
  let reply: { status?: number; stop_reason?: string; content?: object[] } = {};
  const bodies: { model: string; system: string; messages: Turn[]; output_config: object; tools?: unknown }[] = [];
  const server = http.createServer((req, res) => {
    assert.equal(req.headers.authorization, "Bearer llave-falsa");
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      bodies.push(JSON.parse(raw));
      res.writeHead(reply.status ?? 200, { "content-type": "application/json", "x-should-retry": "false" });
      res.end(JSON.stringify(reply.status
        ? { type: "error", error: { type: "error", message: "detalle" } }
        : { id: "m", type: "message", role: "assistant", model: "m", content: reply.content, stop_reason: reply.stop_reason ?? "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    const ask = askWith(db, "llave-falsa");
    reply = { content: [{ type: "thinking", thinking: "", signature: "s" }, { type: "text", text: "Debe **$1,699.00**.\n" }] };
    const history: Turn[] = [{ role: "user", content: "hola" }, { role: "assistant", content: "¿Qué necesitas?" }];
    assert.equal(await ask("¿Cuánto debe Dental Sur?", history, { botName: "Don Claudio" }), "Debe $1,699.00.");
    assert.equal(bodies[0].model, "claude-haiku-5-5");
    assert.deepEqual(bodies[0].messages, [...history, { role: "user", content: "¿Cuánto debe Dental Sur?" }]);
    assert.ok(bodies[0].system.startsWith("Te llamas Don Claudio y llevas la secretaría") && bodies[0].system.includes("## Dental Sur"));
    for (const bad of [{ stop_reason: "max_tokens", content: [{ type: "text", text: "Debe $1," }] }, { stop_reason: "refusal", content: [] }, { content: [{ type: "text", text: " " }] }]) {
      reply = bad;
      await assert.rejects(ask("x", []), /respuesta incompleta/);
    }
    for (const [status, text] of [[401, /ANTHROPIC_API_KEY/], [402, /saldo/], [400, /saldo/], [429, /límite/], [500, /otra vez/]] as const) {
      reply = { status };
      await assert.rejects(ask("x", []), (e) => { assert.match(askProblem(e), text); assert.ok(!askProblem(e).includes("detalle")); return true; });
    }
  } finally {
    delete process.env.ANTHROPIC_BASE_URL;
    server.close();
    server.closeAllConnections();
  }
});
