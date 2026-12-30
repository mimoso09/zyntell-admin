/**
 * worker.ts — Proceso de tareas (corre junto al panel, en el mismo contenedor).
 *
 * Cada minuto:
 *  - genera las mensualidades que ya toca cobrar y los gastos fijos del día;
 *  - marca sin señal a los bots que dejaron de reportar;
 *  - abre/cierra avisos y manda a Telegram los pendientes;
 *  - limpia sesiones vencidas.
 * Todo el tiempo: contesta lo que le preguntan al bot de Telegram.
 * Cada noche (3:00 a.m. de México): respaldo de la base a R2.
 *
 * Nunca escribe en el log tokens, llaves ni datos de clientes.
 */
import { getDb } from "../src/lib/db";
import { seedIfEmpty } from "../src/lib/seed";
import { ensureMonthlyCharges } from "../src/lib/billing";
import { materializeRecurring } from "../src/lib/expenses";
import { markSilentBots } from "../src/lib/bots";
import { flushTelegram, raiseAlert, syncAlerts, telegramConfig } from "../src/lib/alerts";
import { askWith } from "../src/lib/secretary";
import { telegramApi, TelegramInbox } from "../src/lib/telegram-inbox";
import { pruneSessions } from "../src/lib/auth";
import { getSettings } from "../src/lib/settings";
import { getStorage } from "../src/lib/storage";
import { backupNow } from "../src/lib/backup";
import { hourMx, nowIso, nowMs, todayMx } from "../src/lib/time";

const db = getDb();

function log(msg: string): void {
  console.log(`${new Date().toISOString()} ${msg}`);
}

function getState(key: string): string | null {
  return (db.prepare("SELECT value FROM worker_state WHERE key = ?").get(key) as { value: string } | undefined)?.value ?? null;
}
function setState(key: string, value: string): void {
  db.prepare("INSERT INTO worker_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}
function delState(key: string): void {
  db.prepare("DELETE FROM worker_state WHERE key = ?").run(key);
}

function step(name: string, fn: () => unknown): void {
  try {
    const r = fn();
    if (typeof r === "number" && r > 0) log(`${name}: ${r}`);
  } catch (e) {
    log(`ERROR en ${name}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

// ── Respaldo nocturno ────────────────────────────────────────────────────────
const BACKUP_HOUR = 3;
const BACKUP_MAX_TRIES = 3;
const BACKUP_RETRY_MS = 20 * 60_000;

async function maybeBackup(): Promise<void> {
  const today = todayMx();
  if (hourMx() < BACKUP_HOUR) return;
  if (getState("last_backup_day") === today) return;
  const attempt = JSON.parse(getState("backup_attempt") ?? "null") as { day: string; tries: number; at: number } | null;
  const tries = attempt?.day === today ? attempt.tries : 0;
  if (tries >= BACKUP_MAX_TRIES) return;
  if (attempt?.day === today && nowMs() - attempt.at < BACKUP_RETRY_MS) return;
  setState("backup_attempt", JSON.stringify({ day: today, tries: tries + 1, at: nowMs() }));
  try {
    const r = await backupNow(db, getStorage(), today);
    setState("last_backup", nowIso());
    setState("last_backup_day", today);
    delState("last_backup_error");
    db.prepare("UPDATE alerts SET resolved_at = ? WHERE kind = 'respaldo' AND resolved_at IS NULL").run(nowIso());
    log(`respaldo: ${r.key} (${Math.round(r.bytes / 1024)} KB)`);
  } catch (e) {
    const msg = e instanceof Error ? e.message.slice(0, 160) : "error desconocido";
    setState("last_backup_error", `Falló el ${today}: ${msg}`);
    log(`ERROR en respaldo: ${msg}`);
    if (tries + 1 >= BACKUP_MAX_TRIES) {
      raiseAlert(db, {
        key: `respaldo:${today}`, kind: "respaldo", severity: "aviso",
        title: "No se pudo hacer el respaldo de hoy",
        body: `Se intentó ${BACKUP_MAX_TRIES} veces. Revisa R2 en Ajustes → Sistema.`,
        href: "/ajustes?tab=sistema",
      });
    }
  }
}

// ── Ciclo ────────────────────────────────────────────────────────────────────
let running = false;

async function tick(): Promise<void> {
  if (running) return;
  running = true;
  try {
    const today = todayMx();
    const s = getSettings(db);
    step("mensualidades", () => ensureMonthlyCharges(db, today));
    step("gastos fijos", () => materializeRecurring(db, today));
    step("bots sin señal", () => markSilentBots(db, s.botOfflineMinutes).length);
    step("avisos", () => { const r = syncAlerts(db, today); return r.opened; });
    try {
      const n = await flushTelegram(db, telegramConfig());
      if (n) log(`telegram: ${n} enviados`);
    } catch (e) {
      log(`ERROR en telegram: ${e instanceof Error ? e.name : "desconocido"}`);
    }
    step("sesiones", () => pruneSessions(db));
    await maybeBackup();
    setState("heartbeat", nowIso());
  } finally {
    running = false;
  }
}

step("datos iniciales", () => (seedIfEmpty(db) ? 1 : 0));
log(`proceso de tareas listo (Telegram ${telegramConfig() ? "configurado" : "sin configurar"}, archivos en ${getStorage().kind})`);
void tick();
const timer = setInterval(() => void tick(), 60_000);

// ── Preguntas por Telegram ───────────────────────────────────────────────────
const inboxStop = new AbortController();
let listening = false;
const tg = telegramConfig();
if (tg) {
  const key = process.env.ANTHROPIC_API_KEY?.trim();
  log(`secretaria de Telegram lista (${key ? "con IA" : "solo comandos: falta ANTHROPIC_API_KEY"})`);
  listening = true;
  void new TelegramInbox({ db, cfg: tg, api: telegramApi(tg.token), ask: key ? askWith(db, key) : null, log, signal: inboxStop.signal })
    .run().finally(() => { listening = false; });
}

function stop(signal: string): void {
  log(`deteniendo (${signal})`);
  clearInterval(timer);
  inboxStop.abort();
  const wait = setInterval(() => {
    if (running || listening) return;
    clearInterval(wait);
    db.close();
    process.exit(0);
  }, 100);
}
process.on("SIGTERM", () => stop("SIGTERM"));
process.on("SIGINT", () => stop("SIGINT"));
