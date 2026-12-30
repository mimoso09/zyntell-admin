/**
 * billing.ts — Cobros (lo que cada cliente debe) y pagos (lo que pagó).
 *
 * Reglas:
 * - Mensualidades automáticas: un cobro por mes de calendario desde el mes en
 *   que inicia el servicio, con vencimiento el día de cobro del cliente (5 por
 *   defecto). La primera vence ese día o el día de inicio, lo que sea después.
 *   Con «primer mes gratis», la primera es de $0. Se generan hasta el mes que
 *   vence dentro de los próximos 10 días; solo para clientes activos.
 * - Implementación y otros cobros se capturan a mano; pueden no tener fecha
 *   ("al entregar").
 * - Un pago siempre se aplica a un cobro y no puede pasar de lo que falta.
 *   Los pagos no se borran: se anulan con motivo (queda en la bitácora).
 * - Excedente: (conversaciones del mes − incluidas) en bloques, al precio del
 *   bloque del plan. El panel lo sugiere; ustedes lo confirman.
 */

import type { DB } from "./db";
import { audit, type Actor, SYSTEM } from "./audit";
import { fmtMoney, fmtMoneyShort } from "./money";
import {
  addDays, addMonthsToPeriod, currentPeriod, dayOfPeriod, daysBetween, fmtPeriod, isDate, isPeriod, nowIso, periodsBetween, todayMx,
} from "./time";

export const PAYMENT_METHODS = ["transferencia", "efectivo", "deposito", "tarjeta", "otro"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const CHARGE_KINDS = ["implementacion", "mensualidad", "excedente", "otro"] as const;
export type ChargeKind = (typeof CHARGE_KINDS)[number];

export const METHOD_LABEL: Record<PaymentMethod, string> = {
  transferencia: "Transferencia", efectivo: "Efectivo", deposito: "Depósito", tarjeta: "Tarjeta", otro: "Otro",
};
export const KIND_LABEL: Record<ChargeKind, string> = {
  implementacion: "Implementación", mensualidad: "Mensualidad", excedente: "Excedente", otro: "Otro",
};

export interface ChargeRow {
  id: number;
  client_id: number;
  kind: ChargeKind;
  concept: string;
  period: string | null;
  amount_cents: number;
  due_date: string | null;
  due_note: string | null;
  auto: number;
  cancelled_at: string | null;
  cancel_reason: string | null;
  created_at: string;
  paid_cents: number;
  client_name?: string;
}

export type ChargeStatus = "pagado" | "sin_costo" | "cancelado" | "vencido" | "por_vencer" | "pendiente";

export const STATUS_LABEL: Record<ChargeStatus, string> = {
  pagado: "Pagado", sin_costo: "Sin costo", cancelado: "Cancelado", vencido: "Vencido", por_vencer: "Por vencer", pendiente: "Pendiente",
};

export function remaining(c: Pick<ChargeRow, "amount_cents" | "paid_cents">): number {
  return Math.max(0, c.amount_cents - c.paid_cents);
}

export function chargeStatus(c: ChargeRow, today: string, dueSoonDays: number): ChargeStatus {
  if (c.cancelled_at) return "cancelado";
  if (c.amount_cents === 0) return "sin_costo";
  if (c.paid_cents >= c.amount_cents) return "pagado";
  if (!c.due_date) return "pendiente";
  if (today > c.due_date) return "vencido";
  if (daysBetween(today, c.due_date) <= dueSoonDays) return "por_vencer";
  return "pendiente";
}

export function daysOverdue(c: ChargeRow, today: string): number {
  return c.due_date && today > c.due_date ? daysBetween(c.due_date, today) : 0;
}

const CHARGE_SELECT = `
  SELECT ch.*, cl.name AS client_name,
    COALESCE((SELECT SUM(p.amount_cents) FROM payments p WHERE p.charge_id = ch.id AND p.voided_at IS NULL), 0) AS paid_cents
  FROM charges ch JOIN clients cl ON cl.id = ch.client_id`;

export function getCharge(db: DB, id: number): ChargeRow | undefined {
  return db.prepare(`${CHARGE_SELECT} WHERE ch.id = ?`).get(id) as ChargeRow | undefined;
}

export function listCharges(db: DB, opts: { clientId?: number; openOnly?: boolean } = {}): ChargeRow[] {
  const where: string[] = [];
  const args: unknown[] = [];
  if (opts.clientId) { where.push("ch.client_id = ?"); args.push(opts.clientId); }
  if (opts.openOnly) where.push("ch.cancelled_at IS NULL");
  const rows = db.prepare(
    `${CHARGE_SELECT} ${where.length ? "WHERE " + where.join(" AND ") : ""}
     ORDER BY CASE WHEN ch.due_date IS NULL THEN 1 ELSE 0 END, ch.due_date DESC, ch.id DESC`
  ).all(...args) as ChargeRow[];
  return opts.openOnly ? rows.filter((r) => r.amount_cents > r.paid_cents) : rows;
}

// ── Clientes (datos mínimos que necesita la cobranza) ────────────────────────

interface BillingClient {
  id: number;
  name: string;
  status: string;
  monthly_cents: number;
  service_start: string | null;
  free_first_month: number;
  billing_day: number;
  grace_days: number;
  ended_on: string | null;
  plan_id: number | null;
}

// ── Mensualidades automáticas ────────────────────────────────────────────────

export const LOOKAHEAD_DAYS = 10;

export function monthlyDueDate(c: Pick<BillingClient, "service_start" | "billing_day">, period: string): string {
  const due = dayOfPeriod(period, c.billing_day);
  if (c.service_start && period === c.service_start.slice(0, 7) && c.service_start > due) return c.service_start;
  return due;
}

/**
 * Crea las mensualidades que falten. Idempotente: nunca duplica un periodo,
 * ni regenera una mensualidad que se canceló a mano.
 */
export function ensureMonthlyCharges(db: DB, today: string = todayMx()): number {
  const clients = db.prepare(
    "SELECT * FROM clients WHERE status = 'activo' AND service_start IS NOT NULL"
  ).all() as BillingClient[];
  let created = 0;
  for (const c of clients) {
    const start = c.service_start!.slice(0, 7);
    const lastPeriod = addDays(today, LOOKAHEAD_DAYS).slice(0, 7);
    const endPeriod = c.ended_on ? (c.ended_on.slice(0, 7) < lastPeriod ? c.ended_on.slice(0, 7) : lastPeriod) : lastPeriod;
    if (start > endPeriod) continue;
    for (const p of periodsBetween(start, endPeriod)) {
      const due = monthlyDueDate(c, p);
      if (daysBetween(today, due) > LOOKAHEAD_DAYS) continue;
      const exists = db.prepare("SELECT 1 FROM charges WHERE client_id = ? AND kind = 'mensualidad' AND period = ?").get(c.id, p);
      if (exists) continue;
      const free = c.free_first_month === 1 && p === start;
      const amount = free ? 0 : c.monthly_cents;
      const concept = free ? `Mensualidad de ${fmtPeriod(p)} (primer mes gratis)` : `Mensualidad de ${fmtPeriod(p)}`;
      db.transaction(() => {
        const id = db.prepare(
          `INSERT INTO charges (client_id, kind, concept, period, amount_cents, due_date, auto, created_at)
           VALUES (?, 'mensualidad', ?, ?, ?, ?, 1, ?)`
        ).run(c.id, concept, p, amount, due, nowIso()).lastInsertRowid as number;
        audit(db, SYSTEM, {
          action: "generar", entityType: "cobro", entityId: id, clientId: c.id,
          summary: `Generó la ${concept.toLowerCase()} de ${c.name}: ${fmtMoneyShort(amount)}, vence ${due}`,
        });
      })();
      created++;
    }
  }
  return created;
}

/** La próxima mensualidad con costo que todavía no se genera (aparecen 10 días antes de vencer). */
export function nextMonthly(db: DB, c: BillingClient, today: string = todayMx()): { period: string; dueDate: string; amountCents: number } | null {
  if (c.status !== "activo" || !c.service_start || c.monthly_cents === 0) return null;
  const start = c.service_start.slice(0, 7);
  const exists = db.prepare("SELECT 1 FROM charges WHERE client_id = ? AND kind = 'mensualidad' AND period = ?");
  let p = start > today.slice(0, 7) ? start : today.slice(0, 7);
  while ((c.free_first_month === 1 && p === start) || exists.get(c.id, p)) p = addMonthsToPeriod(p, 1);
  if (c.ended_on && p > c.ended_on.slice(0, 7)) return null;
  return { period: p, dueDate: monthlyDueDate(c, p), amountCents: c.monthly_cents };
}

// ── Cobros manuales ──────────────────────────────────────────────────────────

export interface NewCharge {
  clientId: number;
  kind: ChargeKind;
  concept: string;
  amountCents: number;
  dueDate: string | null;
  dueNote?: string | null;
  period?: string | null;
}

export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export function addCharge(db: DB, actor: Actor, n: NewCharge): Result<{ id: number }> {
  const concept = n.concept.trim();
  if (!CHARGE_KINDS.includes(n.kind)) return { ok: false, error: "Tipo de cobro inválido." };
  if (concept.length < 3 || concept.length > 160) return { ok: false, error: "Escribe el concepto del cobro." };
  if (!Number.isSafeInteger(n.amountCents) || n.amountCents < 0) return { ok: false, error: "Monto inválido." };
  if (n.dueDate !== null && !isDate(n.dueDate)) return { ok: false, error: "Fecha de vencimiento inválida." };
  if (n.period != null && !isPeriod(n.period)) return { ok: false, error: "Periodo inválido." };
  const client = db.prepare("SELECT id, name FROM clients WHERE id = ?").get(n.clientId) as { id: number; name: string } | undefined;
  if (!client) return { ok: false, error: "Cliente no encontrado." };
  if (n.period && (n.kind === "mensualidad" || n.kind === "excedente")) {
    const dup = db.prepare("SELECT 1 FROM charges WHERE client_id = ? AND kind = ? AND period = ? AND cancelled_at IS NULL").get(n.clientId, n.kind, n.period);
    if (dup) return { ok: false, error: `Ya hay un cobro de ${KIND_LABEL[n.kind].toLowerCase()} para ${fmtPeriod(n.period)}.` };
  }
  const id = db.transaction(() => {
    const id = db.prepare(
      `INSERT INTO charges (client_id, kind, concept, period, amount_cents, due_date, due_note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(n.clientId, n.kind, concept, n.period ?? null, n.amountCents, n.dueDate, n.dueNote?.trim() || null, nowIso()).lastInsertRowid as number;
    audit(db, actor, {
      action: "crear", entityType: "cobro", entityId: id, clientId: n.clientId,
      summary: `Agregó el cobro «${concept}» a ${client.name}: ${fmtMoney(n.amountCents)}${n.dueDate ? `, vence ${n.dueDate}` : n.dueNote ? ` (${n.dueNote})` : ""}`,
    });
    return id;
  })();
  return { ok: true, id };
}

export function updateCharge(
  db: DB, actor: Actor, id: number, u: { concept: string; amountCents: number; dueDate: string | null; dueNote?: string | null }
): Result {
  const c = getCharge(db, id);
  if (!c) return { ok: false, error: "Cobro no encontrado." };
  if (c.cancelled_at) return { ok: false, error: "El cobro está cancelado." };
  const concept = u.concept.trim();
  if (concept.length < 3 || concept.length > 160) return { ok: false, error: "Escribe el concepto del cobro." };
  if (!Number.isSafeInteger(u.amountCents) || u.amountCents < 0) return { ok: false, error: "Monto inválido." };
  if (u.amountCents < c.paid_cents) return { ok: false, error: `Ya se pagaron ${fmtMoney(c.paid_cents)}; el monto no puede ser menor.` };
  if (u.dueDate !== null && !isDate(u.dueDate)) return { ok: false, error: "Fecha de vencimiento inválida." };
  db.transaction(() => {
    db.prepare("UPDATE charges SET concept = ?, amount_cents = ?, due_date = ?, due_note = ? WHERE id = ?")
      .run(concept, u.amountCents, u.dueDate, u.dueNote?.trim() || null, id);
    const changes: string[] = [];
    if (c.amount_cents !== u.amountCents) changes.push(`monto ${fmtMoney(c.amount_cents)} → ${fmtMoney(u.amountCents)}`);
    if (c.due_date !== u.dueDate) changes.push(`vencimiento ${c.due_date ?? "sin fecha"} → ${u.dueDate ?? "sin fecha"}`);
    if (c.concept !== concept) changes.push(`concepto «${c.concept}» → «${concept}»`);
    audit(db, actor, {
      action: "editar", entityType: "cobro", entityId: id, clientId: c.client_id,
      summary: `Editó el cobro «${concept}» de ${c.client_name}${changes.length ? ": " + changes.join("; ") : ""}`,
    });
  })();
  return { ok: true };
}

export function cancelCharge(db: DB, actor: Actor, id: number, reason: string): Result {
  const c = getCharge(db, id);
  if (!c) return { ok: false, error: "Cobro no encontrado." };
  if (c.cancelled_at) return { ok: false, error: "Ya estaba cancelado." };
  if (c.paid_cents > 0) return { ok: false, error: "Tiene pagos registrados. Anula primero los pagos." };
  const r = reason.trim();
  if (r.length < 3) return { ok: false, error: "Escribe el motivo de la cancelación." };
  db.transaction(() => {
    db.prepare("UPDATE charges SET cancelled_at = ?, cancel_reason = ? WHERE id = ?").run(nowIso(), r.slice(0, 300), id);
    audit(db, actor, {
      action: "cancelar", entityType: "cobro", entityId: id, clientId: c.client_id,
      summary: `Canceló el cobro «${c.concept}» de ${c.client_name} (${fmtMoney(c.amount_cents)}). Motivo: ${r}`,
    });
  })();
  return { ok: true };
}

// ── Pagos ────────────────────────────────────────────────────────────────────

export interface PaymentRow {
  id: number;
  client_id: number;
  charge_id: number | null;
  amount_cents: number;
  paid_on: string;
  method: PaymentMethod;
  reference: string | null;
  notes: string | null;
  created_by: number | null;
  created_at: string;
  voided_at: string | null;
  void_reason: string | null;
  charge_concept: string | null;
  client_name: string;
  created_by_name: string | null;
}

export function listPayments(db: DB, opts: { clientId?: number; period?: string; includeVoided?: boolean; limit?: number } = {}): PaymentRow[] {
  const where: string[] = [];
  const args: unknown[] = [];
  if (opts.clientId) { where.push("p.client_id = ?"); args.push(opts.clientId); }
  if (opts.period) { where.push("substr(p.paid_on, 1, 7) = ?"); args.push(opts.period); }
  if (!opts.includeVoided) where.push("p.voided_at IS NULL");
  args.push(opts.limit ?? 500);
  return db.prepare(
    `SELECT p.*, ch.concept AS charge_concept, cl.name AS client_name, u.name AS created_by_name
     FROM payments p JOIN clients cl ON cl.id = p.client_id
     LEFT JOIN charges ch ON ch.id = p.charge_id LEFT JOIN users u ON u.id = p.created_by
     ${where.length ? "WHERE " + where.join(" AND ") : ""}
     ORDER BY p.paid_on DESC, p.id DESC LIMIT ?`
  ).all(...args) as PaymentRow[];
}

export interface NewPayment {
  chargeId: number;
  amountCents: number;
  paidOn: string;
  method: PaymentMethod;
  reference?: string | null;
  notes?: string | null;
}

export function recordPayment(db: DB, actor: Actor, n: NewPayment, today: string = todayMx()): Result<{ id: number }> {
  return db.transaction((): Result<{ id: number }> => {
    const c = getCharge(db, n.chargeId);
    if (!c) return { ok: false, error: "Cobro no encontrado." };
    if (c.cancelled_at) return { ok: false, error: "El cobro está cancelado." };
    if (!Number.isSafeInteger(n.amountCents) || n.amountCents <= 0) return { ok: false, error: "Escribe el monto pagado." };
    const left = remaining(c);
    if (left === 0) return { ok: false, error: "Ese cobro ya está pagado." };
    if (n.amountCents > left) return { ok: false, error: `El pago pasa de lo que falta (${fmtMoney(left)}).` };
    if (!isDate(n.paidOn)) return { ok: false, error: "Fecha de pago inválida." };
    if (n.paidOn > today) return { ok: false, error: "La fecha de pago no puede ser futura." };
    if (!PAYMENT_METHODS.includes(n.method)) return { ok: false, error: "Forma de pago inválida." };
    const id = db.prepare(
      `INSERT INTO payments (client_id, charge_id, amount_cents, paid_on, method, reference, notes, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(c.client_id, c.id, n.amountCents, n.paidOn, n.method, n.reference?.trim().slice(0, 120) || null,
      n.notes?.trim().slice(0, 500) || null, actor.userId, nowIso()).lastInsertRowid as number;
    const settled = n.amountCents === left;
    audit(db, actor, {
      action: "registrar", entityType: "pago", entityId: id, clientId: c.client_id,
      summary: `Registró un pago de ${fmtMoney(n.amountCents)} de ${c.client_name} por «${c.concept}» (${METHOD_LABEL[n.method].toLowerCase()}, ${n.paidOn})${settled ? " — cobro liquidado" : ` — faltan ${fmtMoney(left - n.amountCents)}`}`,
    });
    return { ok: true, id };
  })();
}

export function voidPayment(db: DB, actor: Actor, id: number, reason: string): Result {
  const p = db.prepare("SELECT p.*, cl.name AS client_name FROM payments p JOIN clients cl ON cl.id = p.client_id WHERE p.id = ?")
    .get(id) as (PaymentRow & { client_name: string }) | undefined;
  if (!p) return { ok: false, error: "Pago no encontrado." };
  if (p.voided_at) return { ok: false, error: "El pago ya estaba anulado." };
  const r = reason.trim();
  if (r.length < 3) return { ok: false, error: "Escribe el motivo para anular el pago." };
  db.transaction(() => {
    db.prepare("UPDATE payments SET voided_at = ?, void_reason = ? WHERE id = ?").run(nowIso(), r.slice(0, 300), id);
    audit(db, actor, {
      action: "anular", entityType: "pago", entityId: id, clientId: p.client_id,
      summary: `Anuló el pago de ${fmtMoney(p.amount_cents)} de ${p.client_name} del ${p.paid_on}. Motivo: ${r}`,
    });
  })();
  return { ok: true };
}

// ── Saldos ───────────────────────────────────────────────────────────────────

export interface ClientBalance {
  /** Lo que falta pagar de cobros ya vencidos. */
  overdueCents: number;
  /** Lo que falta pagar de cobros con fecha que aún no vence (o vence hoy). */
  upcomingCents: number;
  /** Lo que falta pagar de cobros sin fecha (p. ej. "al entregar"). */
  undatedCents: number;
  maxDaysOverdue: number;
  nextDue: ChargeRow | null;
}

export function clientBalance(charges: ChargeRow[], today: string): ClientBalance {
  const b: ClientBalance = { overdueCents: 0, upcomingCents: 0, undatedCents: 0, maxDaysOverdue: 0, nextDue: null };
  for (const c of charges) {
    if (c.cancelled_at) continue;
    const left = remaining(c);
    if (left === 0) continue;
    if (!c.due_date) { b.undatedCents += left; continue; }
    if (today > c.due_date) {
      b.overdueCents += left;
      b.maxDaysOverdue = Math.max(b.maxDaysOverdue, daysOverdue(c, today));
    } else {
      b.upcomingCents += left;
      if (!b.nextDue || c.due_date < b.nextDue.due_date!) b.nextDue = c;
    }
  }
  return b;
}

// ── Excedente de conversaciones ──────────────────────────────────────────────

export interface Overage {
  period: string;
  conversations: number;
  included: number;
  extra: number;
  blocks: number;
  blockSize: number;
  amountCents: number;
}

export function computeOverage(
  conversations: number, plan: { conversations: number; overage_block: number; overage_block_cents: number }, period: string
): Overage {
  const extra = Math.max(0, conversations - plan.conversations);
  const blocks = extra === 0 ? 0 : Math.ceil(extra / plan.overage_block);
  return {
    period, conversations, included: plan.conversations, extra, blocks, blockSize: plan.overage_block,
    amountCents: blocks * plan.overage_block_cents,
  };
}

export function clientConversations(db: DB, clientId: number, period: string): number {
  return (db.prepare(
    "SELECT COALESCE(SUM(u.conversations), 0) AS n FROM bot_usage u JOIN bots b ON b.id = u.bot_id WHERE b.client_id = ? AND u.period = ?"
  ).get(clientId, period) as { n: number }).n;
}

export function overageFor(db: DB, clientId: number, period: string): Overage | null {
  const row = db.prepare(
    "SELECT p.conversations, p.overage_block, p.overage_block_cents FROM clients c JOIN plans p ON p.id = c.plan_id WHERE c.id = ?"
  ).get(clientId) as { conversations: number; overage_block: number; overage_block_cents: number } | undefined;
  if (!row) return null;
  return computeOverage(clientConversations(db, clientId, period), row, period);
}

/** Agrega el excedente de un mes ya cerrado como cobro, con vencimiento en el siguiente día de cobro. */
export function addOverageCharge(db: DB, actor: Actor, clientId: number, period: string, today: string = todayMx()): Result<{ id: number }> {
  if (!isPeriod(period) || period >= currentPeriod()) return { ok: false, error: "El excedente se cobra cuando el mes ya cerró." };
  const ov = overageFor(db, clientId, period);
  if (!ov) return { ok: false, error: "El cliente no tiene plan asignado." };
  if (ov.amountCents === 0) return { ok: false, error: `En ${fmtPeriod(period)} no hubo excedente.` };
  const c = db.prepare("SELECT billing_day FROM clients WHERE id = ?").get(clientId) as { billing_day: number };
  const nextPeriod = addMonthsToPeriod(period, 1);
  let due = dayOfPeriod(nextPeriod, c.billing_day);
  if (due < today) due = today;
  return addCharge(db, actor, {
    clientId, kind: "excedente", period, amountCents: ov.amountCents, dueDate: due,
    concept: `Excedente de ${fmtPeriod(period)}: ${ov.extra.toLocaleString("es-MX")} conversaciones extra (${ov.blocks} × ${ov.blockSize})`,
  });
}

export { SYSTEM };
