/**
 * expenses.ts — Gastos de Zyntell: generales (servidor, dominio, licencias…)
 * o de un cliente (su número, su consumo de IA, plantillas de Meta…).
 *
 * - Todo se guarda también en pesos (mxn_cents) con el tipo de cambio del día
 *   en que se registra; así los reportes no cambian si luego cambia el dólar.
 * - Gastos fijos (recurring_expenses): el proceso de tareas registra el gasto
 *   cuando llega su fecha y mueve la siguiente fecha un mes o un año.
 * - Los gastos no se borran del todo: quedan marcados (deleted_at) y en la bitácora.
 */

import type { DB } from "./db";
import { audit, type Actor, SYSTEM } from "./audit";
import { fmtMoney, usdToMxnCents } from "./money";
import { getSettings } from "./settings";
import { addMonths, daysBetween, isDate, nowIso, todayMx } from "./time";

export const EXPENSE_CATEGORIES = ["infraestructura", "dominio_correo", "software", "ia", "whatsapp", "publicidad", "comisiones", "otro"] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];
export const CATEGORY_LABEL: Record<ExpenseCategory, string> = {
  infraestructura: "Servidor e infraestructura",
  dominio_correo: "Dominio y correo",
  software: "Licencias y software",
  ia: "Inteligencia artificial",
  whatsapp: "WhatsApp / Meta",
  publicidad: "Publicidad",
  comisiones: "Comisiones bancarias",
  otro: "Otro",
};
export type Currency = "MXN" | "USD";

export interface Expense {
  id: number;
  client_id: number | null;
  recurring_id: number | null;
  category: ExpenseCategory;
  concept: string;
  spent_on: string;
  amount_cents: number;
  currency: Currency;
  mxn_cents: number;
  notes: string | null;
  created_by: number | null;
  created_at: string;
  deleted_at: string | null;
  client_name: string | null;
}

export interface RecurringExpense {
  id: number;
  client_id: number | null;
  category: ExpenseCategory;
  concept: string;
  amount_cents: number;
  currency: Currency;
  every: "mensual" | "anual";
  next_date: string;
  active: number;
  notes: string | null;
  created_at: string;
  client_name: string | null;
}

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

function toMxn(db: DB, amountCents: number, currency: Currency): number {
  return currency === "USD" ? usdToMxnCents(amountCents, getSettings(db).usdMxnRateMilli) : amountCents;
}

const label = (amountCents: number, currency: Currency) => fmtMoney(amountCents, currency);

export function listExpenses(db: DB, opts: { from?: string; to?: string; clientId?: number | "general"; limit?: number } = {}): Expense[] {
  const where = ["e.deleted_at IS NULL"];
  const args: unknown[] = [];
  if (opts.from) { where.push("e.spent_on >= ?"); args.push(opts.from); }
  if (opts.to) { where.push("e.spent_on <= ?"); args.push(opts.to); }
  if (opts.clientId === "general") where.push("e.client_id IS NULL");
  else if (opts.clientId) { where.push("e.client_id = ?"); args.push(opts.clientId); }
  args.push(opts.limit ?? 1000);
  return db.prepare(
    `SELECT e.*, c.name AS client_name FROM expenses e LEFT JOIN clients c ON c.id = e.client_id
     WHERE ${where.join(" AND ")} ORDER BY e.spent_on DESC, e.id DESC LIMIT ?`
  ).all(...args) as Expense[];
}

export function getExpense(db: DB, id: number): Expense | undefined {
  return db.prepare("SELECT e.*, c.name AS client_name FROM expenses e LEFT JOIN clients c ON c.id = e.client_id WHERE e.id = ?")
    .get(id) as Expense | undefined;
}

export interface ExpenseInput {
  clientId: number | null;
  category: ExpenseCategory;
  concept: string;
  spentOn: string;
  amountCents: number;
  currency: Currency;
  notes?: string | null;
}

function validateExpense(db: DB, i: ExpenseInput): string | null {
  if (!EXPENSE_CATEGORIES.includes(i.category)) return "Categoría inválida.";
  const concept = i.concept.trim();
  if (concept.length < 2 || concept.length > 160) return "Escribe el concepto del gasto.";
  if (!isDate(i.spentOn)) return "Fecha inválida.";
  if (i.spentOn > todayMx()) return "La fecha del gasto no puede ser futura. Para pagos que se repiten usa «Gastos fijos».";
  if (!Number.isSafeInteger(i.amountCents) || i.amountCents <= 0) return "Escribe el monto.";
  if (i.currency !== "MXN" && i.currency !== "USD") return "Moneda inválida.";
  if (i.clientId !== null && !db.prepare("SELECT 1 FROM clients WHERE id = ?").get(i.clientId)) return "Cliente no encontrado.";
  return null;
}

function clientName(db: DB, id: number | null): string | null {
  if (id === null) return null;
  return (db.prepare("SELECT name FROM clients WHERE id = ?").get(id) as { name: string } | undefined)?.name ?? null;
}

export function addExpense(db: DB, actor: Actor, i: ExpenseInput): Result<{ id: number }> {
  const problem = validateExpense(db, i);
  if (problem) return { ok: false, error: problem };
  const mxn = toMxn(db, i.amountCents, i.currency);
  const id = db.transaction(() => {
    const id = db.prepare(
      `INSERT INTO expenses (client_id, category, concept, spent_on, amount_cents, currency, mxn_cents, notes, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(i.clientId, i.category, i.concept.trim(), i.spentOn, i.amountCents, i.currency, mxn,
      i.notes?.trim().slice(0, 500) || null, actor.userId, nowIso()).lastInsertRowid as number;
    const who = clientName(db, i.clientId);
    audit(db, actor, {
      action: "crear", entityType: "gasto", entityId: id, clientId: i.clientId,
      summary: `Registró el gasto «${i.concept.trim()}»${who ? ` de ${who}` : " (general)"}: ${label(i.amountCents, i.currency)}${i.currency === "USD" ? ` ≈ ${fmtMoney(mxn)}` : ""}, ${i.spentOn}`,
    });
    return id;
  })();
  return { ok: true, id };
}

export function updateExpense(db: DB, actor: Actor, id: number, i: ExpenseInput): Result {
  const e = getExpense(db, id);
  if (!e || e.deleted_at) return { ok: false, error: "Gasto no encontrado." };
  const problem = validateExpense(db, i);
  if (problem) return { ok: false, error: problem };
  // Si no cambió el monto ni la moneda, se conserva el tipo de cambio original.
  const mxn = e.amount_cents === i.amountCents && e.currency === i.currency ? e.mxn_cents : toMxn(db, i.amountCents, i.currency);
  db.transaction(() => {
    db.prepare(
      "UPDATE expenses SET client_id = ?, category = ?, concept = ?, spent_on = ?, amount_cents = ?, currency = ?, mxn_cents = ?, notes = ? WHERE id = ?"
    ).run(i.clientId, i.category, i.concept.trim(), i.spentOn, i.amountCents, i.currency, mxn, i.notes?.trim().slice(0, 500) || null, id);
    audit(db, actor, {
      action: "editar", entityType: "gasto", entityId: id, clientId: i.clientId ?? e.client_id,
      summary: `Editó el gasto «${i.concept.trim()}»: ${label(e.amount_cents, e.currency)} → ${label(i.amountCents, i.currency)}, ${e.spent_on} → ${i.spentOn}`,
    });
  })();
  return { ok: true };
}

export function deleteExpense(db: DB, actor: Actor, id: number): Result {
  const e = getExpense(db, id);
  if (!e || e.deleted_at) return { ok: false, error: "Gasto no encontrado." };
  db.transaction(() => {
    db.prepare("UPDATE expenses SET deleted_at = ? WHERE id = ?").run(nowIso(), id);
    audit(db, actor, {
      action: "borrar", entityType: "gasto", entityId: id, clientId: e.client_id,
      summary: `Borró el gasto «${e.concept}» de ${label(e.amount_cents, e.currency)} del ${e.spent_on}`,
    });
  })();
  return { ok: true };
}

// ── Gastos fijos ─────────────────────────────────────────────────────────────

export function listRecurring(db: DB, includeInactive = false): RecurringExpense[] {
  return db.prepare(
    `SELECT r.*, c.name AS client_name FROM recurring_expenses r LEFT JOIN clients c ON c.id = r.client_id
     ${includeInactive ? "" : "WHERE r.active = 1"} ORDER BY r.active DESC, r.next_date, r.id`
  ).all() as RecurringExpense[];
}

export function getRecurring(db: DB, id: number): RecurringExpense | undefined {
  return db.prepare("SELECT r.*, c.name AS client_name FROM recurring_expenses r LEFT JOIN clients c ON c.id = r.client_id WHERE r.id = ?")
    .get(id) as RecurringExpense | undefined;
}

export interface RecurringInput {
  clientId: number | null;
  category: ExpenseCategory;
  concept: string;
  amountCents: number;
  currency: Currency;
  every: "mensual" | "anual";
  nextDate: string;
  notes?: string | null;
}

function validateRecurring(db: DB, i: RecurringInput): string | null {
  if (!EXPENSE_CATEGORIES.includes(i.category)) return "Categoría inválida.";
  if (i.concept.trim().length < 2 || i.concept.trim().length > 160) return "Escribe el concepto.";
  if (!Number.isSafeInteger(i.amountCents) || i.amountCents <= 0) return "Escribe el monto.";
  if (i.currency !== "MXN" && i.currency !== "USD") return "Moneda inválida.";
  if (i.every !== "mensual" && i.every !== "anual") return "Frecuencia inválida.";
  if (!isDate(i.nextDate)) return "Fecha del próximo cargo inválida.";
  if (i.clientId !== null && !db.prepare("SELECT 1 FROM clients WHERE id = ?").get(i.clientId)) return "Cliente no encontrado.";
  return null;
}

export function addRecurring(db: DB, actor: Actor, i: RecurringInput): Result<{ id: number }> {
  const problem = validateRecurring(db, i);
  if (problem) return { ok: false, error: problem };
  const id = db.transaction(() => {
    const id = db.prepare(
      `INSERT INTO recurring_expenses (client_id, category, concept, amount_cents, currency, every, next_date, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(i.clientId, i.category, i.concept.trim(), i.amountCents, i.currency, i.every, i.nextDate, i.notes?.trim().slice(0, 500) || null, nowIso())
      .lastInsertRowid as number;
    audit(db, actor, {
      action: "crear", entityType: "gasto_recurrente", entityId: id, clientId: i.clientId,
      summary: `Agregó el gasto fijo «${i.concept.trim()}»: ${label(i.amountCents, i.currency)} ${i.every}, próximo cargo ${i.nextDate}`,
    });
    return id;
  })();
  return { ok: true, id };
}

export function updateRecurring(db: DB, actor: Actor, id: number, i: RecurringInput & { active: boolean }): Result {
  const r = getRecurring(db, id);
  if (!r) return { ok: false, error: "Gasto fijo no encontrado." };
  const problem = validateRecurring(db, i);
  if (problem) return { ok: false, error: problem };
  db.transaction(() => {
    db.prepare(
      `UPDATE recurring_expenses SET client_id = ?, category = ?, concept = ?, amount_cents = ?, currency = ?, every = ?, next_date = ?, notes = ?, active = ?
       WHERE id = ?`
    ).run(i.clientId, i.category, i.concept.trim(), i.amountCents, i.currency, i.every, i.nextDate, i.notes?.trim().slice(0, 500) || null, i.active ? 1 : 0, id);
    const parts: string[] = [];
    if (r.amount_cents !== i.amountCents || r.currency !== i.currency) parts.push(`monto ${label(r.amount_cents, r.currency)} → ${label(i.amountCents, i.currency)}`);
    if (r.next_date !== i.nextDate) parts.push(`próximo cargo ${r.next_date} → ${i.nextDate}`);
    if (r.every !== i.every) parts.push(`frecuencia ${r.every} → ${i.every}`);
    if (!!r.active !== i.active) parts.push(i.active ? "reactivado" : "pausado");
    audit(db, actor, {
      action: "editar", entityType: "gasto_recurrente", entityId: id, clientId: i.clientId ?? r.client_id,
      summary: `Editó el gasto fijo «${i.concept.trim()}»${parts.length ? ": " + parts.join("; ") : ""}`,
    });
  })();
  return { ok: true };
}

/**
 * Registra los gastos fijos cuya fecha ya llegó y mueve su próxima fecha.
 * Idempotente (índice único por gasto fijo + fecha). Devuelve cuántos registró.
 */
export function materializeRecurring(db: DB, today: string = todayMx()): number {
  const due = db.prepare("SELECT * FROM recurring_expenses WHERE active = 1 AND next_date <= ?").all(today) as RecurringExpense[];
  let n = 0;
  for (const r of due) {
    db.transaction(() => {
      let date = r.next_date;
      // Por si el proceso estuvo apagado varios periodos: registra cada uno.
      for (let guard = 0; date <= today && guard < 36; guard++) {
        const mxn = toMxn(db, r.amount_cents, r.currency);
        const res = db.prepare(
          `INSERT OR IGNORE INTO expenses (client_id, recurring_id, category, concept, spent_on, amount_cents, currency, mxn_cents, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(r.client_id, r.id, r.category, r.concept, date, r.amount_cents, r.currency, mxn, nowIso());
        if (res.changes > 0) {
          n++;
          audit(db, SYSTEM, {
            action: "generar", entityType: "gasto", entityId: res.lastInsertRowid as number, clientId: r.client_id,
            summary: `Registró el gasto fijo «${r.concept}»: ${label(r.amount_cents, r.currency)}${r.currency === "USD" ? ` ≈ ${fmtMoney(mxn)}` : ""}, ${date}`,
          });
        }
        date = addMonths(date, r.every === "anual" ? 12 : 1);
      }
      db.prepare("UPDATE recurring_expenses SET next_date = ? WHERE id = ?").run(date, r.id);
    })();
  }
  return n;
}

/** Gastos fijos anuales que se renuevan dentro de `days` días (para avisar). */
export function upcomingRenewals(db: DB, days: number, today: string = todayMx()): (RecurringExpense & { daysLeft: number })[] {
  return listRecurring(db)
    .filter((r) => r.every === "anual")
    .map((r) => ({ ...r, daysLeft: daysBetween(today, r.next_date) }))
    .filter((r) => r.daysLeft >= 0 && r.daysLeft <= days);
}

/** Costo mensual aproximado de los gastos fijos activos, en pesos (anuales ÷ 12). */
export function monthlyFixedCost(db: DB): number {
  let total = 0;
  for (const r of listRecurring(db)) {
    const mxn = toMxn(db, r.amount_cents, r.currency);
    total += r.every === "anual" ? Math.round(mxn / 12) : mxn;
  }
  return total;
}
