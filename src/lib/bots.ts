/**
 * bots.ts — Bots de los clientes: su llave de reporte, su señal (latido) y
 * sus conteos del mes.
 *
 * Privacidad: el bot solo manda NÚMEROS (conversaciones, mensajes, citas…) y
 * su estado. Nunca nombres, teléfonos ni textos de pacientes. El validador
 * rechaza cualquier campo que no esté en la lista.
 *
 * Llave: se muestra UNA sola vez al crearla; en la base solo queda su SHA-256
 * y los últimos 4 caracteres para reconocerla.
 */

import type { DB } from "./db";
import { audit, type Actor } from "./audit";
import { randomToken, sha256 } from "./crypto";
import { currentPeriod, isPeriod, nowIso, nowMs } from "./time";

export interface Bot {
  id: number;
  client_id: number;
  name: string;
  token_hint: string;
  created_at: string;
  revoked_at: string | null;
  last_seen_at: string | null;
  last_status: string | null;
  online_state: "desconocido" | "en_linea" | "sin_senal";
  state_changed_at: string | null;
  client_name: string;
}

export const USAGE_FIELDS = [
  "conversations", "messages_in", "messages_out", "appointments_created", "appointments_cancelled",
  "appointments_rescheduled", "handoffs", "errors", "ai_cost_usd_micros", "templates_sent",
] as const;
export type UsageField = (typeof USAGE_FIELDS)[number];
export type Usage = Record<UsageField, number>;

export const USAGE_LABEL: Record<UsageField, string> = {
  conversations: "Conversaciones",
  messages_in: "Mensajes recibidos",
  messages_out: "Mensajes enviados",
  appointments_created: "Citas agendadas",
  appointments_cancelled: "Citas canceladas",
  appointments_rescheduled: "Citas reagendadas",
  handoffs: "Pases a asesor",
  errors: "Errores",
  ai_cost_usd_micros: "Costo de IA (USD)",
  templates_sent: "Plantillas enviadas",
};

const TOKEN_PREFIX = "zad_bot_";

const BOT_SELECT = "SELECT b.id, b.client_id, b.name, b.token_hint, b.created_at, b.revoked_at, b.last_seen_at, b.last_status, b.online_state, b.state_changed_at, c.name AS client_name FROM bots b JOIN clients c ON c.id = b.client_id";

export function listBots(db: DB, opts: { clientId?: number; includeRevoked?: boolean } = {}): Bot[] {
  const where: string[] = [];
  const args: unknown[] = [];
  if (!opts.includeRevoked) where.push("b.revoked_at IS NULL");
  if (opts.clientId) { where.push("b.client_id = ?"); args.push(opts.clientId); }
  return db.prepare(`${BOT_SELECT} ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY b.revoked_at IS NOT NULL, c.name, b.id`).all(...args) as Bot[];
}

export function getBot(db: DB, id: number): Bot | undefined {
  return db.prepare(`${BOT_SELECT} WHERE b.id = ?`).get(id) as Bot | undefined;
}

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

/** Crea el bot y devuelve su llave (solo esta vez). */
export function createBot(db: DB, actor: Actor, clientId: number, name: string): Result<{ id: number; token: string }> {
  const n = name.trim();
  if (n.length < 2 || n.length > 80) return { ok: false, error: "Escribe un nombre para el bot (ej. «WhatsApp principal»)." };
  const client = db.prepare("SELECT name FROM clients WHERE id = ?").get(clientId) as { name: string } | undefined;
  if (!client) return { ok: false, error: "Cliente no encontrado." };
  const token = TOKEN_PREFIX + randomToken(32);
  const id = db.transaction(() => {
    const id = db.prepare("INSERT INTO bots (client_id, name, token_hash, token_hint, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(clientId, n, sha256(token), token.slice(-4), nowIso()).lastInsertRowid as number;
    audit(db, actor, { action: "crear", entityType: "bot", entityId: id, clientId, summary: `Conectó el bot «${n}» de ${client.name} (llave …${token.slice(-4)})` });
    return id;
  })();
  return { ok: true, id, token };
}

/** Cambia la llave (la anterior deja de servir al instante). */
export function rotateBotToken(db: DB, actor: Actor, id: number): Result<{ token: string }> {
  const b = getBot(db, id);
  if (!b || b.revoked_at) return { ok: false, error: "Bot no encontrado." };
  const token = TOKEN_PREFIX + randomToken(32);
  db.transaction(() => {
    db.prepare("UPDATE bots SET token_hash = ?, token_hint = ? WHERE id = ?").run(sha256(token), token.slice(-4), id);
    audit(db, actor, { action: "rotar_llave", entityType: "bot", entityId: id, clientId: b.client_id, summary: `Cambió la llave del bot «${b.name}» de ${b.client_name} (…${b.token_hint} → …${token.slice(-4)})` });
  })();
  return { ok: true, token };
}

export function revokeBot(db: DB, actor: Actor, id: number): Result {
  const b = getBot(db, id);
  if (!b || b.revoked_at) return { ok: false, error: "Bot no encontrado." };
  db.transaction(() => {
    db.prepare("UPDATE bots SET revoked_at = ?, online_state = 'desconocido', state_changed_at = ? WHERE id = ?").run(nowIso(), nowIso(), id);
    audit(db, actor, { action: "desconectar", entityType: "bot", entityId: id, clientId: b.client_id, summary: `Desconectó el bot «${b.name}» de ${b.client_name}; su llave ya no sirve` });
  })();
  return { ok: true };
}

export function botByToken(db: DB, token: string): { id: number; client_id: number; online_state: Bot["online_state"] } | undefined {
  if (!token.startsWith(TOKEN_PREFIX) || token.length > 120) return undefined;
  return db.prepare("SELECT id, client_id, online_state FROM bots WHERE token_hash = ? AND revoked_at IS NULL").get(sha256(token)) as
    | { id: number; client_id: number; online_state: Bot["online_state"] }
    | undefined;
}

// ── Reporte del bot ──────────────────────────────────────────────────────────

export interface IngestPayload {
  status: "ok" | "degradado";
  version: string | null;
  usage: ({ period: string } & Usage) | null;
  events: { kind: "inicio" | "error" | "aviso"; code: string }[];
}

const MAX_COUNT = 10_000_000;
const MAX_AI_MICROS = 100_000_000_000; // 100 000 USD

/**
 * Valida el cuerpo que manda el bot. Estricto: cualquier campo desconocido se
 * rechaza (así nunca entra por error un dato de paciente).
 */
export function parseIngest(body: unknown, now: number = nowMs()): { ok: true; value: IngestPayload } | { ok: false; error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "body" };
  const b = body as Record<string, unknown>;
  const allowedTop = new Set(["status", "version", "usage", "events"]);
  for (const k of Object.keys(b)) if (!allowedTop.has(k)) return { ok: false, error: `campo no permitido: ${k.slice(0, 40)}` };

  const status = b.status ?? "ok";
  if (status !== "ok" && status !== "degradado") return { ok: false, error: "status" };
  let version: string | null = null;
  if (b.version !== undefined && b.version !== null) {
    if (typeof b.version !== "string" || !/^[\w.+-]{1,40}$/.test(b.version)) return { ok: false, error: "version" };
    version = b.version;
  }

  let usage: IngestPayload["usage"] = null;
  if (b.usage !== undefined && b.usage !== null) {
    if (typeof b.usage !== "object" || Array.isArray(b.usage)) return { ok: false, error: "usage" };
    const u = b.usage as Record<string, unknown>;
    for (const k of Object.keys(u)) if (k !== "period" && !(USAGE_FIELDS as readonly string[]).includes(k)) return { ok: false, error: `campo no permitido: usage.${k.slice(0, 40)}` };
    if (!isPeriod(u.period)) return { ok: false, error: "usage.period" };
    const cur = currentPeriod(now);
    // Solo el mes en curso o el anterior (el bot puede cerrar el mes con unos minutos de retraso).
    const prev = (() => { const [y, m] = cur.split("-").map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`; })();
    if (u.period !== cur && u.period !== prev) return { ok: false, error: "usage.period fuera de rango" };
    const vals = {} as Usage;
    for (const f of USAGE_FIELDS) {
      const v = u[f] ?? 0;
      const max = f === "ai_cost_usd_micros" ? MAX_AI_MICROS : MAX_COUNT;
      if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0 || v > max) return { ok: false, error: `usage.${f}` };
      vals[f] = v;
    }
    usage = { period: u.period as string, ...vals };
  }

  const events: IngestPayload["events"] = [];
  if (b.events !== undefined && b.events !== null) {
    if (!Array.isArray(b.events) || b.events.length > 10) return { ok: false, error: "events" };
    for (const e of b.events) {
      if (!e || typeof e !== "object" || Array.isArray(e)) return { ok: false, error: "events" };
      const ev = e as Record<string, unknown>;
      if (Object.keys(ev).some((k) => k !== "kind" && k !== "code")) return { ok: false, error: "events: campo no permitido" };
      if (ev.kind !== "inicio" && ev.kind !== "error" && ev.kind !== "aviso") return { ok: false, error: "events.kind" };
      // Solo códigos, sin texto libre: MAYUSCULAS_CON_GUIONES.
      if (typeof ev.code !== "string" || !/^[A-Z0-9_]{2,60}$/.test(ev.code)) return { ok: false, error: "events.code" };
      events.push({ kind: ev.kind, code: ev.code });
    }
  }
  return { ok: true, value: { status, version, usage, events } };
}

/**
 * Guarda el reporte. Los conteos son TOTALES del mes; se guarda el mayor entre
 * lo que había y lo nuevo (si el bot reinicia y manda menos, no se pierde nada).
 */
export function applyIngest(db: DB, botId: number, p: IngestPayload): { recovered: boolean } {
  return db.transaction(() => {
    const now = nowIso();
    const prev = db.prepare("SELECT online_state FROM bots WHERE id = ?").get(botId) as { online_state: Bot["online_state"] };
    const recovered = prev.online_state === "sin_senal";
    db.prepare(
      `UPDATE bots SET last_seen_at = ?, last_status = ?,
        state_changed_at = CASE WHEN online_state <> 'en_linea' THEN ? ELSE state_changed_at END,
        degraded_since = CASE WHEN ? = 'degradado' THEN COALESCE(degraded_since, ?) END,
        online_state = 'en_linea' WHERE id = ?`
    ).run(now, p.version ? `${p.status} · v${p.version}` : p.status, now, p.status, now, botId);
    if (prev.online_state !== "en_linea") {
      db.prepare("INSERT INTO bot_events (bot_id, at, kind, detail) VALUES (?, ?, ?, ?)").run(botId, now, "en_linea", recovered ? "Volvió la señal" : "Primera señal");
    }
    if (p.usage) {
      const cols = USAGE_FIELDS.join(", ");
      const vals = USAGE_FIELDS.map((f) => `@${f}`).join(", ");
      const upd = USAGE_FIELDS.map((f) => `${f} = MAX(${f}, excluded.${f})`).join(", ");
      db.prepare(
        `INSERT INTO bot_usage (bot_id, period, ${cols}, updated_at) VALUES (@bot_id, @period, ${vals}, @now)
         ON CONFLICT(bot_id, period) DO UPDATE SET ${upd}, updated_at = excluded.updated_at`
      ).run({ ...p.usage, bot_id: botId, now });
    }
    for (const e of p.events) {
      if (isRepeatedFault(db, botId, e.code)) continue;
      db.prepare("INSERT INTO bot_events (bot_id, at, kind, detail) VALUES (?, ?, ?, ?)").run(botId, now, e.kind, e.code);
    }
    // Conserva solo los últimos 500 eventos por bot.
    db.prepare("DELETE FROM bot_events WHERE bot_id = ? AND id NOT IN (SELECT id FROM bot_events WHERE bot_id = ? ORDER BY id DESC LIMIT 500)").run(botId, botId);
    return { recovered };
  })();
}

// ── Fallas de un bot que sigue encendido ─────────────────────────────────────

/**
 * El bot reporta sus fallas con eventos: IA_FALLA… / IA_OK y ENVIO_FALLA… /
 * ENVIO_OK. El último código de cada grupo dice cómo está ahora. Al arrancar
 * repite su estado, porque no sabe qué guardó el panel.
 */
const FAULT_GROUPS = [
  { kind: "bot_ia", prefix: "IA_" },
  { kind: "bot_envio", prefix: "ENVIO_" },
] as const;

/** Minutos seguidos sin atender antes de avisar: un deploy o reconectar WhatsApp tardan menos. */
export const PAUSED_MINUTES = 5;

export type BotFaultKind = "bot_ia" | "bot_envio" | "bot_pausado";

export interface BotFault {
  kind: BotFaultKind;
  /** Identifica esta falla: la misma mientras no se arregle. */
  key: string;
  /** Código que mandó el bot (vacío si está pausado). */
  code: string;
  botId: number;
  clientId: number;
  clientName: string;
}

function lastFaultCode(db: DB, botId: number, prefix: string): string | undefined {
  return (db.prepare("SELECT detail FROM bot_events WHERE bot_id = ? AND kind IN ('error','aviso') AND detail GLOB ? ORDER BY id DESC LIMIT 1")
    .get(botId, `${prefix}*`) as { detail: string } | undefined)?.detail;
}

/** true si el código no cambia nada: la misma falla otra vez, o un «OK» sin falla abierta. */
function isRepeatedFault(db: DB, botId: number, code: string): boolean {
  const g = FAULT_GROUPS.find((x) => code.startsWith(x.prefix));
  return !!g && (lastFaultCode(db, botId, g.prefix) ?? `${g.prefix}OK`) === code;
}

/** Fallas abiertas de los bots conectados. */
export function openBotFaults(db: DB): BotFault[] {
  const bots = db.prepare(
    `SELECT b.id, b.client_id, b.last_seen_at, b.degraded_since, c.name AS client_name, c.status AS client_status
     FROM bots b JOIN clients c ON c.id = b.client_id WHERE b.revoked_at IS NULL`
  ).all() as { id: number; client_id: number; last_seen_at: string | null; degraded_since: string | null; client_name: string; client_status: string }[];
  const out: BotFault[] = [];
  for (const b of bots) {
    const base = { botId: b.id, clientId: b.client_id, clientName: b.client_name };
    for (const g of FAULT_GROUPS) {
      const code = lastFaultCode(db, b.id, g.prefix);
      if (!code || code === `${g.prefix}OK`) continue;
      // La clave sale del primer evento de esta racha: si cambia el motivo, el aviso es el mismo.
      const first = db.prepare(
        `SELECT MIN(id) AS id FROM bot_events WHERE bot_id = @bot AND detail GLOB @any
           AND id > COALESCE((SELECT MAX(id) FROM bot_events WHERE bot_id = @bot AND detail = @ok), 0)`
      ).get({ bot: b.id, any: `${g.prefix}*`, ok: `${g.prefix}OK` }) as { id: number };
      out.push({ ...base, kind: g.kind, key: `${g.kind}:${b.id}:${first.id}`, code });
    }
    // Pausado a propósito (cliente suspendido o dado de baja): no es una falla.
    if (b.client_status === "suspendido" || b.client_status === "baja") continue;
    if (b.degraded_since && b.last_seen_at && Date.parse(b.last_seen_at) - Date.parse(b.degraded_since) >= PAUSED_MINUTES * 60_000) {
      out.push({ ...base, kind: "bot_pausado", key: `bot_pausado:${b.id}:${b.degraded_since}`, code: "" });
    }
  }
  return out;
}

/** ¿El aviso se cerró porque el bot se recuperó? (y no porque se desconectó del panel o se suspendió al cliente) */
export function botRecovered(db: DB, botId: number, kind: BotFaultKind | "bot_sin_senal"): boolean {
  const b = db.prepare("SELECT online_state, degraded_since FROM bots WHERE id = ? AND revoked_at IS NULL").get(botId) as
    | { online_state: Bot["online_state"]; degraded_since: string | null }
    | undefined;
  if (!b) return false;
  if (kind === "bot_sin_senal") return b.online_state === "en_linea";
  if (kind === "bot_pausado") return b.degraded_since === null;
  const prefix = FAULT_GROUPS.find((g) => g.kind === kind)!.prefix;
  return lastFaultCode(db, botId, prefix) === `${prefix}OK`;
}

/** Marca sin señal a los bots que no reportan desde hace `minutes`. Devuelve los que cambiaron. */
export function markSilentBots(db: DB, minutes: number): number[] {
  const limit = new Date(nowMs() - minutes * 60_000).toISOString();
  const rows = db.prepare(
    "SELECT id FROM bots WHERE revoked_at IS NULL AND online_state = 'en_linea' AND (last_seen_at IS NULL OR last_seen_at < ?)"
  ).all(limit) as { id: number }[];
  const now = nowIso();
  for (const r of rows) {
    db.transaction(() => {
      db.prepare("UPDATE bots SET online_state = 'sin_senal', state_changed_at = ? WHERE id = ?").run(now, r.id);
      db.prepare("INSERT INTO bot_events (bot_id, at, kind, detail) VALUES (?, ?, ?, ?)").run(r.id, now, "sin_senal", `Sin señal por más de ${minutes} min`);
    })();
  }
  return rows.map((r) => r.id);
}

export function emptyUsage(): Usage {
  return Object.fromEntries(USAGE_FIELDS.map((f) => [f, 0])) as Usage;
}

/** Conteos de un cliente en un mes (suma de sus bots). */
export function clientUsage(db: DB, clientId: number, period: string): Usage & { updated_at: string | null } {
  const sums = USAGE_FIELDS.map((f) => `COALESCE(SUM(u.${f}), 0) AS ${f}`).join(", ");
  return db.prepare(
    `SELECT ${sums}, MAX(u.updated_at) AS updated_at FROM bot_usage u JOIN bots b ON b.id = u.bot_id WHERE b.client_id = ? AND u.period = ?`
  ).get(clientId, period) as Usage & { updated_at: string | null };
}

/** Conteos por mes de un cliente (para la gráfica), del más viejo al más nuevo. */
export function clientUsageHistory(db: DB, clientId: number, periods: string[]): { period: string; conversations: number; appointments_created: number }[] {
  return periods.map((p) => {
    const u = clientUsage(db, clientId, p);
    return { period: p, conversations: u.conversations, appointments_created: u.appointments_created };
  });
}

export function listBotEvents(db: DB, botId: number, limit = 30): { at: string; kind: string; detail: string | null }[] {
  return db.prepare("SELECT at, kind, detail FROM bot_events WHERE bot_id = ? ORDER BY id DESC LIMIT ?").all(botId, limit) as {
    at: string; kind: string; detail: string | null;
  }[];
}
