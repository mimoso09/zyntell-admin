/**
 * alerts.ts — Avisos del panel (y de Telegram).
 *
 * Cada minuto el proceso de tareas llama a syncAlerts(): calcula qué
 * situaciones están vivas (un bot sin señal, un cobro por vencer, un
 * excedente sin cobrar…) y:
 *  - abre un aviso por cada situación nueva (clave única: nunca se duplica),
 *  - actualiza el texto de los que siguen abiertos («vencido hace 3 días»),
 *  - cierra solo los que ya no aplican (se pagó, volvió la señal…).
 *
 * Telegram: se manda cada aviso una vez. Los urgentes, a cualquier hora; los
 * demás, de 8:00 a 21:00 (hora de México) para no despertar a nadie.
 */

import type { DB } from "./db";
import { chargeStatus, listCharges, overageFor, remaining } from "./billing";
import { upcomingRenewals } from "./expenses";
import { fmtMoney, fmtMoneyShort } from "./money";
import { dueFollowUps } from "./prospects";
import { getSettings, type Settings } from "./settings";
import { addMonthsToPeriod, currentPeriod, daysBetween, fmtDate, fmtInstant, fmtPeriod, nowIso, nowMs, todayMx } from "./time";

export type Severity = "info" | "aviso" | "urgente";

export interface Alert {
  id: number;
  dedupe_key: string;
  kind: string;
  severity: Severity;
  title: string;
  body: string | null;
  href: string | null;
  created_at: string;
  resolved_at: string | null;
  seen_at: string | null;
  notify: number;
  one_shot: number;
  telegram_sent_at: string | null;
  telegram_error: string | null;
  telegram_tries: number;
}

export interface WantedAlert {
  key: string;
  kind: string;
  severity: Severity;
  title: string;
  body?: string | null;
  href?: string | null;
  notify?: boolean;
}

/** Tipos que syncAlerts administra (abre y cierra solo). Los demás los abre/cierra quien los creó. */
export const MANAGED_KINDS = ["bot_sin_senal", "cobro_por_vencer", "cobro_hoy", "cobro_vencido", "cobro_tolerancia", "uso_80", "uso_100", "excedente", "renovacion", "prospecto"] as const;

export const KIND_LABEL: Record<string, string> = {
  bot_sin_senal: "Bot sin señal",
  bot_en_linea: "Bot en línea",
  cobro_por_vencer: "Cobro por vencer",
  cobro_hoy: "Cobro vence hoy",
  cobro_vencido: "Cobro vencido",
  cobro_tolerancia: "Pasó la tolerancia",
  uso_80: "Uso del plan",
  uso_100: "Uso del plan",
  excedente: "Excedente por cobrar",
  renovacion: "Renovación",
  prospecto: "Prospecto",
  respaldo: "Respaldo",
  sistema: "Sistema",
};

/** Abre el aviso si no existe; si existe y sigue abierto, actualiza su texto. */
export function raiseAlert(db: DB, w: WantedAlert): void {
  db.prepare(
    `INSERT INTO alerts (dedupe_key, kind, severity, title, body, href, created_at, notify)
     VALUES (@key, @kind, @severity, @title, @body, @href, @now, @notify)
     ON CONFLICT(dedupe_key) DO UPDATE SET title = excluded.title, body = excluded.body, href = excluded.href,
       severity = excluded.severity
     WHERE alerts.resolved_at IS NULL`
  ).run({ key: w.key, kind: w.kind, severity: w.severity, title: w.title, body: w.body ?? null, href: w.href ?? null, now: nowIso(), notify: w.notify === false ? 0 : 1 });
}

/** Aviso de un solo momento: nace cerrado, solo informa (y se manda por Telegram). */
export function raiseOneShot(db: DB, w: WantedAlert): void {
  db.prepare(
    `INSERT OR IGNORE INTO alerts (dedupe_key, kind, severity, title, body, href, created_at, resolved_at, notify, one_shot)
     VALUES (@key, @kind, @severity, @title, @body, @href, @now, @now, @notify, 1)`
  ).run({ key: w.key, kind: w.kind, severity: w.severity, title: w.title, body: w.body ?? null, href: w.href ?? null, now: nowIso(), notify: w.notify === false ? 0 : 1 });
}

export function resolveAlert(db: DB, key: string): void {
  db.prepare("UPDATE alerts SET resolved_at = ? WHERE dedupe_key = ? AND resolved_at IS NULL").run(nowIso(), key);
}

/** Situaciones vivas ahora mismo. */
export function collectWanted(db: DB, today: string, s: Settings): WantedAlert[] {
  const out: WantedAlert[] = [];

  // Bots sin señal.
  const silent = db.prepare(
    `SELECT b.id, b.name, b.client_id, b.last_seen_at, b.state_changed_at, c.name AS client_name
     FROM bots b JOIN clients c ON c.id = b.client_id WHERE b.revoked_at IS NULL AND b.online_state = 'sin_senal'`
  ).all() as { id: number; name: string; client_id: number; last_seen_at: string | null; state_changed_at: string; client_name: string }[];
  for (const b of silent) {
    out.push({
      key: `bot_sin_senal:${b.id}:${b.state_changed_at}`, kind: "bot_sin_senal", severity: "urgente",
      title: `Sin señal del bot de ${b.client_name}`,
      body: `«${b.name}» no reporta desde ${fmtInstant(b.last_seen_at)}. Revisa el servicio en EasyPanel.`,
      href: `/clientes/${b.client_id}?tab=bots`,
    });
  }

  // Cobros.
  const graceOf = new Map(
    (db.prepare("SELECT id, grace_days FROM clients").all() as { id: number; grace_days: number }[]).map((c) => [c.id, c.grace_days])
  );
  for (const c of listCharges(db, { openOnly: true })) {
    if (!c.due_date || c.amount_cents === 0) continue;
    const st = chargeStatus(c, today, s.dueSoonDays);
    const left = fmtMoney(remaining(c));
    const href = `/clientes/${c.client_id}?tab=cobros`;
    const d = daysBetween(today, c.due_date);
    const base = `${c.concept} · ${left}`;
    if (st === "por_vencer" && d > 0) {
      out.push({ key: `cobro_por_vencer:${c.id}:${c.due_date}`, kind: "cobro_por_vencer", severity: "info",
        title: `${c.client_name}: vence en ${d === 1 ? "1 día" : `${d} días`}`, body: `${base}. Vence el ${fmtDate(c.due_date)}.`, href });
    } else if (d === 0) {
      out.push({ key: `cobro_hoy:${c.id}:${c.due_date}`, kind: "cobro_hoy", severity: "aviso",
        title: `${c.client_name}: vence hoy`, body: `${base}. Usa «Mensaje de cobro» para recordarle.`, href });
    } else if (d < 0) {
      const late = -d;
      const grace = graceOf.get(c.client_id) ?? 10;
      if (late > grace) {
        out.push({ key: `cobro_tolerancia:${c.id}:${c.due_date}`, kind: "cobro_tolerancia", severity: "urgente",
          title: `${c.client_name}: ${late} días sin pagar`,
          body: `${base}. Pasaron los ${grace} días de tolerancia: según el contrato ya se puede suspender el servicio.`, href });
      } else {
        out.push({ key: `cobro_vencido:${c.id}:${c.due_date}`, kind: "cobro_vencido", severity: "aviso",
          title: `${c.client_name}: pago vencido hace ${late === 1 ? "1 día" : `${late} días`}`,
          body: `${base}. Venció el ${fmtDate(c.due_date)}; tolerancia hasta el día ${grace}.`, href });
      }
    }
  }

  // Uso del plan (mes en curso) y excedente del mes anterior.
  const period = currentPeriod();
  const prevPeriod = addMonthsToPeriod(period, -1);
  const clients = db.prepare(
    `SELECT c.id, c.name, c.status, p.conversations FROM clients c JOIN plans p ON p.id = c.plan_id
     WHERE c.status IN ('activo','suspendido') AND EXISTS (SELECT 1 FROM bots b WHERE b.client_id = c.id)`
  ).all() as { id: number; name: string; status: string; conversations: number }[];
  for (const c of clients) {
    const ov = overageFor(db, c.id, period);
    if (ov && c.conversations > 0) {
      const pct = Math.floor((ov.conversations * 100) / c.conversations);
      const href = `/clientes/${c.id}?tab=uso`;
      if (pct >= 100) {
        out.push({ key: `uso_100:${c.id}:${period}`, kind: "uso_100", severity: "aviso",
          title: `${c.name} ya pasó sus conversaciones del mes`,
          body: `${ov.conversations.toLocaleString("es-MX")} de ${c.conversations.toLocaleString("es-MX")} (${pct} %). Excedente estimado: ${fmtMoneyShort(ov.amountCents)}.`, href });
      } else if (pct >= 80) {
        out.push({ key: `uso_80:${c.id}:${period}`, kind: "uso_80", severity: "info",
          title: `${c.name} va en ${pct} % de su plan`,
          body: `${ov.conversations.toLocaleString("es-MX")} de ${c.conversations.toLocaleString("es-MX")} conversaciones en ${fmtPeriod(period)}.`, href });
      }
    }
    const prev = overageFor(db, c.id, prevPeriod);
    if (prev && prev.amountCents > 0) {
      const charged = db.prepare("SELECT 1 FROM charges WHERE client_id = ? AND kind = 'excedente' AND period = ? AND cancelled_at IS NULL").get(c.id, prevPeriod);
      if (!charged) {
        out.push({ key: `excedente:${c.id}:${prevPeriod}`, kind: "excedente", severity: "aviso",
          title: `${c.name}: excedente de ${fmtPeriod(prevPeriod)} por cobrar`,
          body: `${prev.extra.toLocaleString("es-MX")} conversaciones extra → ${fmtMoney(prev.amountCents)}. Agrégalo con un clic desde la ficha del cliente.`,
          href: `/clientes/${c.id}?tab=cobros` });
      }
    }
  }

  // Renovaciones de gastos anuales.
  for (const r of upcomingRenewals(db, s.renewalDays, today)) {
    out.push({ key: `renovacion:${r.id}:${r.next_date}`, kind: "renovacion", severity: r.daysLeft <= 3 ? "aviso" : "info",
      title: `Se renueva ${r.concept} ${r.daysLeft === 0 ? "hoy" : `en ${r.daysLeft} días`}`,
      body: `${fmtMoney(r.amount_cents, r.currency)} el ${fmtDate(r.next_date)}. Revisa que la tarjeta tenga fondos.`, href: "/gastos?tab=fijos" });
  }

  // Prospectos: siguiente paso para mañana, hoy o atrasado.
  for (const p of dueFollowUps(db, todayPlus(today, 1))) {
    const d = daysBetween(today, p.next_step_on!);
    const when = d === 1 ? "Mañana" : d === 0 ? "Hoy" : `Atrasado ${-d === 1 ? "1 día" : `${-d} días`}`;
    out.push({ key: `prospecto:${p.id}:${p.next_step_on}:${d === 1 ? "antes" : "dia"}`, kind: "prospecto", severity: d < 0 ? "aviso" : "info",
      title: `${when}: ${p.next_step}`, body: `${p.business_name}.`, href: `/prospectos/${p.id}` });
  }
  return out;
}

function todayPlus(today: string, days: number): string {
  const [y, m, d] = today.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

/** Abre, actualiza y cierra avisos. Devuelve cuántos abrió y cerró. */
export function syncAlerts(db: DB, today: string = todayMx()): { opened: number; resolved: number } {
  const s = getSettings(db);
  const wanted = collectWanted(db, today, s);
  return db.transaction(() => {
    const before = (db.prepare("SELECT COUNT(*) AS n FROM alerts").get() as { n: number }).n;
    for (const w of wanted) raiseAlert(db, w);
    const opened = (db.prepare("SELECT COUNT(*) AS n FROM alerts").get() as { n: number }).n - before;

    const keys = new Set(wanted.map((w) => w.key));
    const placeholders = MANAGED_KINDS.map(() => "?").join(",");
    const open = db.prepare(`SELECT * FROM alerts WHERE resolved_at IS NULL AND kind IN (${placeholders})`).all(...MANAGED_KINDS) as Alert[];
    let resolved = 0;
    for (const a of open) {
      if (keys.has(a.dedupe_key)) continue;
      db.prepare("UPDATE alerts SET resolved_at = ? WHERE id = ?").run(nowIso(), a.id);
      resolved++;
      if (a.kind === "bot_sin_senal") {
        const mins = Math.max(1, Math.round((nowMs() - Date.parse(a.created_at)) / 60_000));
        raiseOneShot(db, {
          key: `bot_en_linea:${a.id}`, kind: "bot_en_linea", severity: "info",
          title: a.title.replace("Sin señal del bot de", "Volvió la señal del bot de"),
          body: `Llevaba unos ${mins} min sin señal desde el aviso.`, href: a.href,
          // Solo avisa por Telegram que volvió si también se avisó que se cayó.
          notify: !!a.telegram_sent_at,
        });
      }
    }
    return { opened, resolved };
  })();
}

// ── Consultas para el panel ──────────────────────────────────────────────────

const SEVERITY_ORDER = "CASE severity WHEN 'urgente' THEN 0 WHEN 'aviso' THEN 1 ELSE 2 END";

export function listOpenAlerts(db: DB): Alert[] {
  return db.prepare(`SELECT * FROM alerts WHERE resolved_at IS NULL ORDER BY ${SEVERITY_ORDER}, created_at DESC`).all() as Alert[];
}

export function listRecentAlerts(db: DB, limit = 50): Alert[] {
  return db.prepare("SELECT * FROM alerts WHERE resolved_at IS NOT NULL ORDER BY COALESCE(resolved_at, created_at) DESC LIMIT ?").all(limit) as Alert[];
}

/** Para la campana: avisos abiertos sin ver + avisos de un solo momento de los últimos 3 días sin ver. */
export function unseenCount(db: DB): { total: number; urgent: number } {
  const since = new Date(nowMs() - 3 * 86_400_000).toISOString();
  const r = db.prepare(
    `SELECT COUNT(*) AS total, SUM(CASE WHEN severity = 'urgente' THEN 1 ELSE 0 END) AS urgent FROM alerts
     WHERE seen_at IS NULL AND (resolved_at IS NULL OR (one_shot = 1 AND created_at >= ?))`
  ).get(since) as { total: number; urgent: number | null };
  return { total: r.total, urgent: r.urgent ?? 0 };
}

export function markAllSeen(db: DB): void {
  db.prepare("UPDATE alerts SET seen_at = ? WHERE seen_at IS NULL").run(nowIso());
}

// ── Telegram ─────────────────────────────────────────────────────────────────

export interface TelegramConfig {
  token: string;
  chatId: string;
  publicUrl: string;
}

export function telegramConfig(env: Record<string, string | undefined> = process.env): TelegramConfig | null {
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId) return null;
  return { token, chatId, publicUrl: (env.PUBLIC_URL || "https://admin.zyntell.com.mx").replace(/\/+$/, "") };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const ICON: Record<Severity, string> = { urgente: "🔴", aviso: "🟡", info: "🔵" };

export function telegramText(a: Pick<Alert, "severity" | "title" | "body" | "href" | "kind">, publicUrl: string): string {
  const icon = a.kind === "bot_en_linea" ? "🟢" : ICON[a.severity];
  const lines = [`${icon} <b>${esc(a.title)}</b>`];
  if (a.body) lines.push(esc(a.body));
  if (a.href) lines.push(`<a href="${esc(publicUrl + a.href)}">Abrir en el panel</a>`);
  return lines.join("\n");
}

/** ¿Es buena hora para avisos no urgentes? 8:00–21:00 hora de México. */
export function isDaytimeMx(ms: number = nowMs()): boolean {
  const h = new Date(ms - 6 * 3_600_000).getUTCHours();
  return h >= 8 && h < 21;
}

export type TelegramSend = (cfg: TelegramConfig, text: string) => Promise<{ ok: true } | { ok: false; error: string }>;

export const sendTelegram: TelegramSend = async (cfg, text) => {
  try {
    const res = await fetch(`https://api.telegram.org/bot${cfg.token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: cfg.chatId, text, parse_mode: "HTML", link_preview_options: { is_disabled: true } }),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return { ok: true };
    // Nunca se guarda la URL (lleva el token): solo el código y la descripción de Telegram.
    let desc = "";
    try { desc = String(((await res.json()) as { description?: string }).description ?? "").slice(0, 120); } catch { /* sin cuerpo */ }
    return { ok: false, error: `HTTP ${res.status}${desc ? `: ${desc}` : ""}` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.name : "error de red" };
  }
};

/** Manda por Telegram los avisos pendientes. Máximo 3 intentos por aviso; los viejos (>2 días) ya no se mandan. */
export async function flushTelegram(db: DB, cfg: TelegramConfig | null, send: TelegramSend = sendTelegram): Promise<number> {
  if (!cfg) return 0;
  const since = new Date(nowMs() - 2 * 86_400_000).toISOString();
  const daytime = isDaytimeMx();
  const pending = db.prepare(
    `SELECT * FROM alerts WHERE notify = 1 AND telegram_sent_at IS NULL AND telegram_tries < 3 AND created_at >= ?
       AND (resolved_at IS NULL OR one_shot = 1) ORDER BY ${SEVERITY_ORDER}, id LIMIT 20`
  ).all(since) as Alert[];
  let sent = 0;
  for (const a of pending) {
    if (a.severity !== "urgente" && !daytime) continue;
    const r = await send(cfg, telegramText(a, cfg.publicUrl));
    if (r.ok) {
      db.prepare("UPDATE alerts SET telegram_sent_at = ?, telegram_error = NULL, telegram_tries = telegram_tries + 1 WHERE id = ?").run(nowIso(), a.id);
      sent++;
    } else {
      db.prepare("UPDATE alerts SET telegram_error = ?, telegram_tries = telegram_tries + 1 WHERE id = ?").run(r.error, a.id);
    }
  }
  return sent;
}
