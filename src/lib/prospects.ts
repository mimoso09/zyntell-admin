/**
 * prospects.ts — Prospectos: cotizado → ganado (pasa a cliente con sus datos)
 * o perdido (con motivo). Un perdido se puede reabrir.
 */

import type { DB } from "./db";
import { audit, type Actor } from "./audit";
import { addCharge } from "./billing";
import { createClient } from "./clients";
import { fmtMoney } from "./money";
import { getPlan } from "./plans";
import { isDate, nowIso, todayMx } from "./time";

export const PROSPECT_STATUSES = ["cotizado", "ganado", "perdido"] as const;
export type ProspectStatus = (typeof PROSPECT_STATUSES)[number];
export const PROSPECT_STATUS_LABEL: Record<ProspectStatus, string> = { cotizado: "Cotizado", ganado: "Ganado", perdido: "Perdido" };

export interface Prospect {
  id: number;
  business_name: string;
  business_type: string | null;
  contact_name: string | null;
  contact_phone: string | null;
  contact_email: string | null;
  plan_id: number | null;
  quoted_monthly_cents: number | null;
  quoted_implementation_cents: number | null;
  status: ProspectStatus;
  quoted_on: string | null;
  next_step: string | null;
  next_step_on: string | null;
  lost_reason: string | null;
  closed_on: string | null;
  client_id: number | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  plan_name: string | null;
}

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const SELECT = "SELECT pr.*, p.name AS plan_name FROM prospects pr LEFT JOIN plans p ON p.id = pr.plan_id";

export function getProspect(db: DB, id: number): Prospect | undefined {
  return db.prepare(`${SELECT} WHERE pr.id = ?`).get(id) as Prospect | undefined;
}

export function listProspects(db: DB, status?: ProspectStatus): Prospect[] {
  return db.prepare(
    `${SELECT} ${status ? "WHERE pr.status = ?" : ""}
     ORDER BY CASE pr.status WHEN 'cotizado' THEN 0 WHEN 'ganado' THEN 1 ELSE 2 END,
       CASE WHEN pr.next_step_on IS NULL THEN 1 ELSE 0 END, pr.next_step_on, pr.updated_at DESC`
  ).all(...(status ? [status] : [])) as Prospect[];
}

export interface ProspectInput {
  businessName: string;
  businessType?: string | null;
  contactName?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  planId: number | null;
  quotedMonthlyCents: number | null;
  quotedImplementationCents: number | null;
  quotedOn?: string | null;
  nextStep?: string | null;
  nextStepOn?: string | null;
  notes?: string | null;
}

const clean = (v: string | null | undefined, max = 200): string | null => {
  const t = (v ?? "").trim();
  return t ? t.slice(0, max) : null;
};

function validate(db: DB, i: ProspectInput): string | null {
  const n = i.businessName.trim();
  if (n.length < 2 || n.length > 120) return "Escribe el nombre del negocio.";
  if (i.planId !== null && !getPlan(db, i.planId)) return "Plan inválido.";
  for (const v of [i.quotedMonthlyCents, i.quotedImplementationCents]) {
    if (v !== null && (!Number.isSafeInteger(v) || v < 0)) return "Monto cotizado inválido.";
  }
  if (i.quotedOn && !isDate(i.quotedOn)) return "Fecha de cotización inválida.";
  if (i.nextStepOn && !isDate(i.nextStepOn)) return "Fecha del siguiente paso inválida.";
  if (i.nextStepOn && !clean(i.nextStep)) return "Escribe cuál es el siguiente paso.";
  if (i.contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(i.contactEmail.trim())) return "Correo inválido.";
  return null;
}

function row(i: ProspectInput) {
  return {
    business_name: i.businessName.trim(),
    business_type: clean(i.businessType, 80),
    contact_name: clean(i.contactName, 120),
    contact_phone: clean(i.contactPhone, 40),
    contact_email: clean(i.contactEmail, 160),
    plan_id: i.planId,
    quoted_monthly_cents: i.quotedMonthlyCents,
    quoted_implementation_cents: i.quotedImplementationCents,
    quoted_on: i.quotedOn || null,
    next_step: clean(i.nextStep, 200),
    next_step_on: i.nextStepOn || null,
    notes: clean(i.notes, 4000),
  };
}

export function createProspect(db: DB, actor: Actor, i: ProspectInput): Result<{ id: number }> {
  const problem = validate(db, i);
  if (problem) return { ok: false, error: problem };
  const r = row(i);
  const now = nowIso();
  const id = db.transaction(() => {
    const id = db.prepare(
      `INSERT INTO prospects (business_name, business_type, contact_name, contact_phone, contact_email, plan_id, quoted_monthly_cents,
        quoted_implementation_cents, status, quoted_on, next_step, next_step_on, notes, created_at, updated_at)
       VALUES (@business_name, @business_type, @contact_name, @contact_phone, @contact_email, @plan_id, @quoted_monthly_cents,
        @quoted_implementation_cents, 'cotizado', @quoted_on, @next_step, @next_step_on, @notes, @now, @now)`
    ).run({ ...r, now }).lastInsertRowid as number;
    audit(db, actor, {
      action: "crear", entityType: "prospecto", entityId: id,
      summary: `Agregó al prospecto ${r.business_name}${r.next_step ? `. Siguiente paso: ${r.next_step}${r.next_step_on ? ` (${r.next_step_on})` : ""}` : ""}`,
    });
    return id;
  })();
  return { ok: true, id };
}

export function updateProspect(db: DB, actor: Actor, id: number, i: ProspectInput): Result {
  const p = getProspect(db, id);
  if (!p) return { ok: false, error: "Prospecto no encontrado." };
  if (p.status === "ganado") return { ok: false, error: "Este prospecto ya es cliente; edita al cliente." };
  const problem = validate(db, i);
  if (problem) return { ok: false, error: problem };
  const r = row(i);
  db.transaction(() => {
    db.prepare(
      `UPDATE prospects SET business_name=@business_name, business_type=@business_type, contact_name=@contact_name, contact_phone=@contact_phone,
        contact_email=@contact_email, plan_id=@plan_id, quoted_monthly_cents=@quoted_monthly_cents,
        quoted_implementation_cents=@quoted_implementation_cents, quoted_on=@quoted_on, next_step=@next_step, next_step_on=@next_step_on,
        notes=@notes, updated_at=@now WHERE id=@id`
    ).run({ ...r, now: nowIso(), id });
    const parts: string[] = [];
    if (p.next_step !== r.next_step || p.next_step_on !== r.next_step_on) {
      parts.push(r.next_step ? `siguiente paso: ${r.next_step}${r.next_step_on ? ` (${r.next_step_on})` : ""}` : "sin siguiente paso");
    }
    if (p.quoted_monthly_cents !== r.quoted_monthly_cents && r.quoted_monthly_cents !== null) parts.push(`cotización ${fmtMoney(r.quoted_monthly_cents)}/mes`);
    audit(db, actor, {
      action: "editar", entityType: "prospecto", entityId: id,
      summary: `Editó al prospecto ${r.business_name}${parts.length ? ": " + parts.join("; ") : ""}`,
    });
  })();
  return { ok: true };
}

export function markLost(db: DB, actor: Actor, id: number, reason: string): Result {
  const p = getProspect(db, id);
  if (!p) return { ok: false, error: "Prospecto no encontrado." };
  if (p.status !== "cotizado") return { ok: false, error: "Solo un prospecto cotizado se puede marcar como perdido." };
  const r = reason.trim();
  if (r.length < 3) return { ok: false, error: "Escribe por qué se perdió (sirve para aprender)." };
  db.transaction(() => {
    db.prepare("UPDATE prospects SET status = 'perdido', lost_reason = ?, closed_on = ?, next_step = NULL, next_step_on = NULL, updated_at = ? WHERE id = ?")
      .run(r.slice(0, 300), todayMx(), nowIso(), id);
    audit(db, actor, { action: "perder", entityType: "prospecto", entityId: id, summary: `Marcó como perdido a ${p.business_name}. Motivo: ${r}` });
  })();
  return { ok: true };
}

export function reopenProspect(db: DB, actor: Actor, id: number): Result {
  const p = getProspect(db, id);
  if (!p) return { ok: false, error: "Prospecto no encontrado." };
  if (p.status !== "perdido") return { ok: false, error: "Solo se reabre un prospecto perdido." };
  db.transaction(() => {
    db.prepare("UPDATE prospects SET status = 'cotizado', closed_on = NULL, updated_at = ? WHERE id = ?").run(nowIso(), id);
    audit(db, actor, { action: "reabrir", entityType: "prospecto", entityId: id, summary: `Reabrió al prospecto ${p.business_name}` });
  })();
  return { ok: true };
}

export type ImplementationSplit = "ninguno" | "uno" | "mitad";

export interface WinInput {
  planId: number;
  monthlyCents: number;
  implementationCents: number;
  /** Cómo se cobra la implementación: no crear cobro, un solo pago, o 50 % anticipo + 50 % al entregar. */
  split: ImplementationSplit;
  /** Vencimiento del primer (o único) pago de implementación. */
  firstDue: string;
  freeFirstMonth: boolean;
  termMonths: number | null;
  billingDay: number;
  graceDays: number;
  botDomain?: string | null;
}

/** Ganado: crea al cliente con los datos del prospecto (y los cobros de implementación) en un solo paso. */
export function winProspect(db: DB, actor: Actor, id: number, w: WinInput): Result<{ clientId: number }> {
  const p = getProspect(db, id);
  if (!p) return { ok: false, error: "Prospecto no encontrado." };
  if (p.status !== "cotizado") return { ok: false, error: "Solo un prospecto cotizado se puede marcar como ganado." };
  if (!getPlan(db, w.planId)) return { ok: false, error: "Elige el plan contratado." };
  if (!Number.isSafeInteger(w.implementationCents) || w.implementationCents < 0) return { ok: false, error: "Monto de implementación inválido." };
  if (w.split !== "ninguno" && w.implementationCents === 0) return { ok: false, error: "Escribe el monto de implementación o elige «no crear cobro»." };
  if (w.split !== "ninguno" && !isDate(w.firstDue)) return { ok: false, error: "Fecha del primer pago inválida." };

  try {
    const clientId = db.transaction(() => {
      const c = createClient(db, actor, {
        name: p.business_name, businessType: p.business_type, contactName: p.contact_name, contactPhone: p.contact_phone,
        contactEmail: p.contact_email, botDomain: w.botDomain ?? null, planId: w.planId, monthlyCents: w.monthlyCents,
        termMonths: w.termMonths, freeFirstMonth: w.freeFirstMonth, billingDay: w.billingDay, graceDays: w.graceDays,
        notes: p.notes,
      }, { status: "implementacion", prospectId: p.id });
      if (!c.ok) throw new UserError(c.error);
      const charges: { concept: string; amount: number; due: string | null; note: string | null }[] = [];
      if (w.split === "uno") {
        charges.push({ concept: "Implementación", amount: w.implementationCents, due: w.firstDue, note: null });
      } else if (w.split === "mitad") {
        const first = Math.ceil(w.implementationCents / 2);
        charges.push({ concept: "Implementación — anticipo (50 %)", amount: first, due: w.firstDue, note: null });
        charges.push({ concept: "Implementación — liquidación (50 %)", amount: w.implementationCents - first, due: null, note: "Al entregar" });
      }
      for (const ch of charges) {
        const r = addCharge(db, actor, { clientId: c.id, kind: "implementacion", concept: ch.concept, amountCents: ch.amount, dueDate: ch.due, dueNote: ch.note });
        if (!r.ok) throw new UserError(r.error);
      }
      db.prepare("UPDATE prospects SET status = 'ganado', client_id = ?, closed_on = ?, next_step = NULL, next_step_on = NULL, updated_at = ? WHERE id = ?")
        .run(c.id, todayMx(), nowIso(), id);
      audit(db, actor, {
        action: "ganar", entityType: "prospecto", entityId: id, clientId: c.id,
        summary: `¡Ganado! ${p.business_name} pasó a cliente${charges.length ? ` con ${charges.length === 1 ? "un cobro" : "dos cobros"} de implementación (${fmtMoney(w.implementationCents)})` : ""}`,
      });
      return c.id;
    })();
    return { ok: true, clientId };
  } catch (e) {
    if (e instanceof UserError) return { ok: false, error: e.message };
    throw e;
  }
}

class UserError extends Error {}

/** Prospectos cotizados con siguiente paso para hoy o atrasado. */
export function dueFollowUps(db: DB, today: string = todayMx()): Prospect[] {
  return listProspects(db, "cotizado").filter((p) => p.next_step_on && p.next_step_on <= today);
}
