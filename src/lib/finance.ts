/**
 * finance.ts — Números del resumen: ingresos fijos al mes, lo cobrado, lo que
 * falta cobrar, gastos y ganancia (total, por mes y por cliente).
 *
 * Criterio de caja: un ingreso cuenta el día en que se cobró (paid_on) y un
 * gasto el día en que se pagó (spent_on). Los gastos generales no se reparten
 * entre clientes: la ganancia por cliente es lo que cobró menos SUS gastos.
 */

import type { DB } from "./db";
import { clientBalance, listCharges, remaining } from "./billing";
import { addMonthsToPeriod, currentPeriod, periodsBetween, todayMx } from "./time";

export interface MonthRow {
  period: string;
  income: number;
  expenses: number;
  profit: number;
}

function monthIncome(db: DB, period: string, clientId?: number): number {
  return (db.prepare(
    `SELECT COALESCE(SUM(amount_cents), 0) AS n FROM payments WHERE voided_at IS NULL AND substr(paid_on, 1, 7) = ? ${clientId ? "AND client_id = ?" : ""}`
  ).get(...(clientId ? [period, clientId] : [period])) as { n: number }).n;
}

function monthExpenses(db: DB, period: string, clientId?: number): number {
  return (db.prepare(
    `SELECT COALESCE(SUM(mxn_cents), 0) AS n FROM expenses WHERE deleted_at IS NULL AND substr(spent_on, 1, 7) = ? ${clientId ? "AND client_id = ?" : ""}`
  ).get(...(clientId ? [period, clientId] : [period])) as { n: number }).n;
}

export function monthlySeries(db: DB, months: number, opts: { clientId?: number; end?: string } = {}): MonthRow[] {
  const end = opts.end ?? currentPeriod();
  const start = addMonthsToPeriod(end, -(months - 1));
  return periodsBetween(start, end).map((p) => {
    const income = monthIncome(db, p, opts.clientId);
    const expenses = monthExpenses(db, p, opts.clientId);
    return { period: p, income, expenses, profit: income - expenses };
  });
}

export interface Overview {
  period: string;
  /** Suma de mensualidades de clientes activos (ingreso fijo esperado al mes). */
  mrr: number;
  activeClients: number;
  implementingClients: number;
  /** Cobrado este mes. */
  collected: number;
  /** Gastos de este mes. */
  expenses: number;
  profit: number;
  /** Falta cobrar: vencido, por vencer (con fecha) y sin fecha (p. ej. "al entregar"). */
  overdue: number;
  upcoming: number;
  undated: number;
  clientsOverdue: number;
  openProspects: number;
  /** Valor mensual de prospectos cotizados (si se ganan todos). */
  pipelineMonthly: number;
}

export function overview(db: DB, today: string = todayMx()): Overview {
  const period = today.slice(0, 7);
  const counts = db.prepare(
    `SELECT
       COALESCE(SUM(CASE WHEN status = 'activo' THEN monthly_cents END), 0) AS mrr,
       SUM(CASE WHEN status = 'activo' THEN 1 ELSE 0 END) AS active,
       SUM(CASE WHEN status = 'implementacion' THEN 1 ELSE 0 END) AS implementing
     FROM clients`
  ).get() as { mrr: number; active: number | null; implementing: number | null };

  const charges = listCharges(db, { openOnly: true });
  const byClient = new Map<number, typeof charges>();
  for (const c of charges) byClient.set(c.client_id, [...(byClient.get(c.client_id) ?? []), c]);
  let overdue = 0, upcoming = 0, undated = 0, clientsOverdue = 0;
  for (const list of byClient.values()) {
    const b = clientBalance(list, today);
    overdue += b.overdueCents;
    upcoming += b.upcomingCents;
    undated += b.undatedCents;
    if (b.overdueCents > 0) clientsOverdue++;
  }

  const pros = db.prepare(
    `SELECT COUNT(*) AS n, COALESCE(SUM(COALESCE(pr.quoted_monthly_cents, p.monthly_cents, 0)), 0) AS monthly
     FROM prospects pr LEFT JOIN plans p ON p.id = pr.plan_id WHERE pr.status = 'cotizado'`
  ).get() as { n: number; monthly: number };

  const collected = monthIncome(db, period);
  const expenses = monthExpenses(db, period);
  return {
    period, mrr: counts.mrr, activeClients: counts.active ?? 0, implementingClients: counts.implementing ?? 0,
    collected, expenses, profit: collected - expenses,
    overdue, upcoming, undated, clientsOverdue,
    openProspects: pros.n, pipelineMonthly: pros.monthly,
  };
}

export interface ClientProfit {
  clientId: number;
  name: string;
  status: string;
  monthly: number;
  income: number;
  expenses: number;
  profit: number;
  /** Margen sobre lo cobrado, en %; null si no ha cobrado nada. */
  margin: number | null;
  owed: number;
}

/** Ganancia por cliente en un rango de meses (incluye ambos extremos). */
export function profitByClient(db: DB, from: string, to: string): ClientProfit[] {
  const rows = db.prepare(
    `SELECT c.id, c.name, c.status, c.monthly_cents,
       (SELECT COALESCE(SUM(p.amount_cents), 0) FROM payments p WHERE p.client_id = c.id AND p.voided_at IS NULL AND substr(p.paid_on, 1, 7) BETWEEN ? AND ?) AS income,
       (SELECT COALESCE(SUM(e.mxn_cents), 0) FROM expenses e WHERE e.client_id = c.id AND e.deleted_at IS NULL AND substr(e.spent_on, 1, 7) BETWEEN ? AND ?) AS expenses
     FROM clients c ORDER BY c.name COLLATE NOCASE`
  ).all(from, to, from, to) as { id: number; name: string; status: string; monthly_cents: number; income: number; expenses: number }[];
  return rows.map((r) => {
    const owed = listCharges(db, { clientId: r.id, openOnly: true }).reduce((s, c) => s + remaining(c), 0);
    const profit = r.income - r.expenses;
    return {
      clientId: r.id, name: r.name, status: r.status, monthly: r.monthly_cents, income: r.income, expenses: r.expenses, profit,
      margin: r.income > 0 ? Math.round((profit * 1000) / r.income) / 10 : null, owed,
    };
  }).filter((r) => r.income > 0 || r.expenses > 0 || r.owed > 0 || r.status === "activo" || r.status === "implementacion");
}

/** Gastos del rango agrupados por categoría (generales y de clientes). */
export function expensesByCategory(db: DB, from: string, to: string): { category: string; total: number }[] {
  return db.prepare(
    `SELECT category, SUM(mxn_cents) AS total FROM expenses WHERE deleted_at IS NULL AND substr(spent_on, 1, 7) BETWEEN ? AND ?
     GROUP BY category ORDER BY total DESC`
  ).all(from, to) as { category: string; total: number }[];
}
