/**
 * Fechas del panel, siempre en hora de México (Ciudad de México, −06:00 fijo:
 * sin horario de verano desde 2022).
 *
 * - Fechas de negocio (vencimientos, pagos, gastos): texto "YYYY-MM-DD".
 * - Periodos de facturación: "YYYY-MM".
 * - Instantes (sesiones, bitácora, latidos de bots): ISO en UTC.
 *
 * El reloj se puede fijar en pruebas con setNowForTest().
 */

const OFFSET_MS = 6 * 60 * 60 * 1000;

let fixedNow: number | null = null;

/** @internal Solo pruebas. */
export function setNowForTest(iso: string | null): void {
  fixedNow = iso === null ? null : new Date(iso).getTime();
  if (fixedNow !== null && Number.isNaN(fixedNow)) throw new Error(`setNowForTest: fecha inválida ${iso}`);
}

export function nowMs(): number {
  return fixedNow ?? Date.now();
}

export function nowIso(): string {
  return new Date(nowMs()).toISOString();
}

const pad = (n: number): string => String(n).padStart(2, "0");

/** Fecha de hoy en México, "YYYY-MM-DD". */
export function todayMx(ms: number = nowMs()): string {
  const d = new Date(ms - OFFSET_MS);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export function currentPeriod(ms: number = nowMs()): string {
  return todayMx(ms).slice(0, 7);
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const PERIOD_RE = /^(\d{4})-(\d{2})$/;

export function isDate(v: unknown): v is string {
  if (typeof v !== "string") return false;
  const m = DATE_RE.exec(v);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

export function isPeriod(v: unknown): v is string {
  if (typeof v !== "string") return false;
  const m = PERIOD_RE.exec(v);
  return !!m && +m[2] >= 1 && +m[2] <= 12 && +m[1] >= 2000 && +m[1] <= 2100;
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d) + days * 86_400_000);
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

/** Días de a hasta b (b − a). */
export function daysBetween(a: string, b: string): number {
  const [y1, m1, d1] = a.split("-").map(Number);
  const [y2, m2, d2] = b.split("-").map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000);
}

export function addMonthsToPeriod(period: string, months: number): string {
  const [y, m] = period.split("-").map(Number);
  const idx = y * 12 + (m - 1) + months;
  return `${Math.floor(idx / 12)}-${pad((idx % 12) + 1)}`;
}

export function periodsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let p = from; p <= to; p = addMonthsToPeriod(p, 1)) out.push(p);
  return out;
}

export function daysInPeriod(period: string): number {
  const [y, m] = period.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Día `day` del periodo, recortado al último día del mes (p. ej. 31 → 28 en febrero). */
export function dayOfPeriod(period: string, day: number): string {
  return `${period}-${pad(Math.min(Math.max(1, day), daysInPeriod(period)))}`;
}

/** Suma meses a una fecha, recortando al último día del mes destino. */
export function addMonths(date: string, months: number): string {
  const p = addMonthsToPeriod(date.slice(0, 7), months);
  return dayOfPeriod(p, Number(date.slice(8, 10)));
}

const MESES = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];
const MESES_CORTOS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

/** "5 de diciembre de 2026" */
export function fmtDate(date: string | null | undefined): string {
  if (!date || !isDate(date)) return "—";
  const [y, m, d] = date.split("-").map(Number);
  return `${d} de ${MESES[m - 1]} de ${y}`;
}

/** "5 dic 2026" */
export function fmtDateShort(date: string | null | undefined): string {
  if (!date || !isDate(date)) return "—";
  const [y, m, d] = date.split("-").map(Number);
  return `${d} ${MESES_CORTOS[m - 1]} ${y}`;
}

/** "diciembre de 2026" */
export function fmtPeriod(period: string): string {
  const [y, m] = period.split("-").map(Number);
  return `${MESES[m - 1]} de ${y}`;
}

export function fmtPeriodShort(period: string): string {
  const [y, m] = period.split("-").map(Number);
  return `${MESES_CORTOS[m - 1]} ${String(y).slice(2)}`;
}

/** Hora del día (0–23) en México. */
export function hourMx(ms: number = nowMs()): number {
  return new Date(ms - OFFSET_MS).getUTCHours();
}

/** Instante ISO → "5 dic 2026, 14:03" en hora de México. */
export function fmtInstant(iso: string | null | undefined): string {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "—";
  const d = new Date(ms - OFFSET_MS);
  return `${d.getUTCDate()} ${MESES_CORTOS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** "hace 3 min", "hace 2 h", "hace 4 días" */
export function fmtAgo(iso: string | null | undefined, now: number = nowMs()): string {
  if (!iso) return "nunca";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "—";
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return "hace un momento";
  const min = Math.round(s / 60);
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 48) return `hace ${h} h`;
  return `hace ${Math.round(h / 24)} días`;
}
