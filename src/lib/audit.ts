/**
 * audit.ts — Bitácora: quién cambió qué y cuándo. Se escribe dentro de la
 * misma transacción que el cambio, así no hay cambio sin registro.
 */

import type { DB } from "./db";
import { nowIso } from "./time";

export interface Actor {
  userId: number | null;
  /** Nombre visible: el del usuario, "Sistema" o "Bot: …". */
  name: string;
}

export const SYSTEM: Actor = { userId: null, name: "Sistema" };

export interface AuditEntry {
  action: string;
  entityType: "cliente" | "cobro" | "pago" | "gasto" | "gasto_recurrente" | "prospecto" | "bot" | "plan" | "ajuste" | "usuario" | "documento" | "sesion";
  entityId?: number | null;
  clientId?: number | null;
  summary: string;
  details?: Record<string, unknown>;
}

export function audit(db: DB, actor: Actor, e: AuditEntry): void {
  db.prepare(
    `INSERT INTO audit_log (at, user_id, actor, action, entity_type, entity_id, client_id, summary, details)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    nowIso(), actor.userId, actor.name, e.action, e.entityType, e.entityId ?? null, e.clientId ?? null,
    e.summary, e.details ? JSON.stringify(e.details) : null
  );
}

export interface AuditRow {
  id: number;
  at: string;
  actor: string;
  action: string;
  entity_type: string;
  entity_id: number | null;
  client_id: number | null;
  summary: string;
  details: string | null;
  client_name: string | null;
}

export function listAudit(db: DB, opts: { clientId?: number; limit?: number; before?: number; q?: string } = {}): AuditRow[] {
  const where: string[] = [];
  const args: unknown[] = [];
  if (opts.clientId) { where.push("a.client_id = ?"); args.push(opts.clientId); }
  if (opts.before) { where.push("a.id < ?"); args.push(opts.before); }
  if (opts.q) { where.push("(a.summary LIKE ? OR a.actor LIKE ?)"); args.push(`%${opts.q}%`, `%${opts.q}%`); }
  args.push(Math.min(opts.limit ?? 50, 200));
  return db.prepare(
    `SELECT a.*, c.name AS client_name FROM audit_log a LEFT JOIN clients c ON c.id = a.client_id
     ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY a.id DESC LIMIT ?`
  ).all(...args) as AuditRow[];
}

/** Diferencias legibles entre dos objetos planos (para "details"). */
export function diff(before: Record<string, unknown>, after: Record<string, unknown>): Record<string, { antes: unknown; despues: unknown }> {
  const out: Record<string, { antes: unknown; despues: unknown }> = {};
  for (const k of Object.keys(after)) {
    if (before[k] !== after[k]) out[k] = { antes: before[k] ?? null, despues: after[k] ?? null };
  }
  return out;
}
