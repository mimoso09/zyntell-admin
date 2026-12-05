/**
 * clients.ts — Clientes de Zyntell (alta, edición, cambios de estado).
 *
 * Estados:
 *  - implementacion: se está construyendo el bot; aún no hay mensualidades.
 *  - activo: el servicio corre; se generan mensualidades desde service_start.
 *  - suspendido: servicio pausado por falta de pago u otro motivo; no se generan mensualidades nuevas.
 *  - baja: terminó la relación (ended_on).
 */

import type { DB } from "./db";
import { audit, diff, type Actor } from "./audit";
import { fmtMoney } from "./money";
import { getPlan } from "./plans";
import { isDate, nowIso, todayMx } from "./time";

export const CLIENT_STATUSES = ["implementacion", "activo", "suspendido", "baja"] as const;
export type ClientStatus = (typeof CLIENT_STATUSES)[number];

export const CLIENT_STATUS_LABEL: Record<ClientStatus, string> = {
  implementacion: "En implementación",
  activo: "Activo",
  suspendido: "Suspendido",
  baja: "Baja",
};

export interface Client {
  id: number;
  name: string;
  business_type: string | null;
  contact_name: string | null;
  contact_phone: string | null;
  contact_email: string | null;
  bot_domain: string | null;
  plan_id: number | null;
  monthly_cents: number;
  status: ClientStatus;
  service_start: string | null;
  term_months: number | null;
  free_first_month: number;
  billing_day: number;
  grace_days: number;
  ended_on: string | null;
  notes: string | null;
  prospect_id: number | null;
  created_at: string;
  updated_at: string;
}

export interface ClientWithPlan extends Client {
  plan_name: string | null;
  plan_conversations: number | null;
}

export function getClient(db: DB, id: number): ClientWithPlan | undefined {
  return db.prepare(
    `SELECT c.*, p.name AS plan_name, p.conversations AS plan_conversations
     FROM clients c LEFT JOIN plans p ON p.id = c.plan_id WHERE c.id = ?`
  ).get(id) as ClientWithPlan | undefined;
}

export function listClients(db: DB, opts: { includeEnded?: boolean } = {}): ClientWithPlan[] {
  return db.prepare(
    `SELECT c.*, p.name AS plan_name, p.conversations AS plan_conversations
     FROM clients c LEFT JOIN plans p ON p.id = c.plan_id
     ${opts.includeEnded ? "" : "WHERE c.status <> 'baja'"}
     ORDER BY CASE c.status WHEN 'activo' THEN 0 WHEN 'implementacion' THEN 1 WHEN 'suspendido' THEN 2 ELSE 3 END, c.name COLLATE NOCASE`
  ).all() as ClientWithPlan[];
}

export interface ClientInput {
  name: string;
  businessType?: string | null;
  contactName?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  botDomain?: string | null;
  planId: number | null;
  monthlyCents: number;
  serviceStart?: string | null;
  termMonths?: number | null;
  freeFirstMonth: boolean;
  billingDay: number;
  graceDays: number;
  notes?: string | null;
}

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const clean = (v: string | null | undefined, max = 200): string | null => {
  const t = (v ?? "").trim();
  return t ? t.slice(0, max) : null;
};

function validate(db: DB, i: ClientInput): string | null {
  const name = i.name.trim();
  if (name.length < 2 || name.length > 120) return "Escribe el nombre del cliente.";
  if (i.planId !== null && !getPlan(db, i.planId)) return "Plan inválido.";
  if (!Number.isSafeInteger(i.monthlyCents) || i.monthlyCents < 0) return "Mensualidad inválida.";
  if (i.serviceStart && !isDate(i.serviceStart)) return "Fecha de inicio inválida.";
  if (i.termMonths != null && (!Number.isInteger(i.termMonths) || i.termMonths < 0 || i.termMonths > 120)) return "Plazo inválido.";
  if (!Number.isInteger(i.billingDay) || i.billingDay < 1 || i.billingDay > 28) return "El día de cobro va del 1 al 28.";
  if (!Number.isInteger(i.graceDays) || i.graceDays < 0 || i.graceDays > 60) return "Días de tolerancia inválidos (0 a 60).";
  if (i.contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(i.contactEmail.trim())) return "Correo de contacto inválido.";
  if (i.botDomain && !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(i.botDomain.trim())) return "Dominio del bot inválido (ej. bot.cliente.com).";
  return null;
}

function row(i: ClientInput) {
  return {
    name: i.name.trim(),
    business_type: clean(i.businessType, 80),
    contact_name: clean(i.contactName, 120),
    contact_phone: clean(i.contactPhone, 40),
    contact_email: clean(i.contactEmail, 160),
    bot_domain: clean(i.botDomain, 160)?.toLowerCase() ?? null,
    plan_id: i.planId,
    monthly_cents: i.monthlyCents,
    service_start: i.serviceStart || null,
    term_months: i.termMonths ?? null,
    free_first_month: i.freeFirstMonth ? 1 : 0,
    billing_day: i.billingDay,
    grace_days: i.graceDays,
    notes: clean(i.notes, 4000),
  };
}

export function createClient(
  db: DB, actor: Actor, i: ClientInput, extra: { status?: ClientStatus; prospectId?: number | null } = {}
): Result<{ id: number }> {
  const problem = validate(db, i);
  if (problem) return { ok: false, error: problem };
  const status = extra.status ?? "implementacion";
  if (status === "activo" && !i.serviceStart) return { ok: false, error: "Para un cliente activo indica la fecha de inicio del servicio." };
  const r = row(i);
  const now = nowIso();
  const id = db.transaction(() => {
    const id = db.prepare(
      `INSERT INTO clients (name, business_type, contact_name, contact_phone, contact_email, bot_domain, plan_id, monthly_cents,
        status, service_start, term_months, free_first_month, billing_day, grace_days, notes, prospect_id, created_at, updated_at)
       VALUES (@name, @business_type, @contact_name, @contact_phone, @contact_email, @bot_domain, @plan_id, @monthly_cents,
        @status, @service_start, @term_months, @free_first_month, @billing_day, @grace_days, @notes, @prospect_id, @now, @now)`
    ).run({ ...r, status, prospect_id: extra.prospectId ?? null, now }).lastInsertRowid as number;
    const plan = i.planId ? getPlan(db, i.planId) : undefined;
    audit(db, actor, {
      action: "crear", entityType: "cliente", entityId: id, clientId: id,
      summary: `Dio de alta a ${r.name}${plan ? ` (plan ${plan.name}, ${fmtMoney(r.monthly_cents)}/mes)` : ""}`,
    });
    return id;
  })();
  return { ok: true, id };
}

export function updateClient(db: DB, actor: Actor, id: number, i: ClientInput): Result {
  const before = getClient(db, id);
  if (!before) return { ok: false, error: "Cliente no encontrado." };
  const problem = validate(db, i);
  if (problem) return { ok: false, error: problem };
  const r = row(i);
  if (before.status === "activo" && !r.service_start) return { ok: false, error: "Un cliente activo necesita fecha de inicio." };
  if (before.service_start && r.service_start !== before.service_start) {
    const generated = db.prepare("SELECT COUNT(*) AS n FROM charges WHERE client_id = ? AND kind = 'mensualidad' AND auto = 1 AND cancelled_at IS NULL").get(id) as { n: number };
    if (generated.n > 0) return { ok: false, error: "Ya hay mensualidades generadas; para mover la fecha de inicio cancela primero esas mensualidades." };
  }
  db.transaction(() => {
    db.prepare(
      `UPDATE clients SET name=@name, business_type=@business_type, contact_name=@contact_name, contact_phone=@contact_phone,
        contact_email=@contact_email, bot_domain=@bot_domain, plan_id=@plan_id, monthly_cents=@monthly_cents,
        service_start=@service_start, term_months=@term_months, free_first_month=@free_first_month, billing_day=@billing_day,
        grace_days=@grace_days, notes=@notes, updated_at=@now WHERE id=@id`
    ).run({ ...r, now: nowIso(), id });
    const d = diff(before as unknown as Record<string, unknown>, r as unknown as Record<string, unknown>);
    const labels: Record<string, string> = {
      name: "nombre", business_type: "giro", contact_name: "contacto", contact_phone: "teléfono", contact_email: "correo",
      bot_domain: "dominio", plan_id: "plan", monthly_cents: "mensualidad", service_start: "inicio", term_months: "plazo",
      free_first_month: "primer mes gratis", billing_day: "día de cobro", grace_days: "tolerancia", notes: "notas",
    };
    const fields = Object.keys(d).map((k) => {
      if (k === "monthly_cents") return `mensualidad ${fmtMoney(Number(d[k].antes))} → ${fmtMoney(Number(d[k].despues))}`;
      return labels[k] ?? k;
    });
    audit(db, actor, {
      action: "editar", entityType: "cliente", entityId: id, clientId: id,
      summary: `Editó a ${r.name}${fields.length ? ": " + fields.join(", ") : " (sin cambios)"}`,
      details: Object.keys(d).length ? d : undefined,
    });
  })();
  return { ok: true };
}

/**
 * Cambia el estado. Activar pide la fecha de inicio del servicio (la primera
 * mensualidad sale de ahí). Dar de baja guarda la fecha de término.
 */
export function setClientStatus(
  db: DB, actor: Actor, id: number, status: ClientStatus, opts: { serviceStart?: string | null; endedOn?: string | null; reason?: string | null } = {}
): Result {
  const c = getClient(db, id);
  if (!c) return { ok: false, error: "Cliente no encontrado." };
  if (!CLIENT_STATUSES.includes(status)) return { ok: false, error: "Estado inválido." };
  if (c.status === status) return { ok: false, error: `El cliente ya está ${CLIENT_STATUS_LABEL[status].toLowerCase()}.` };
  let serviceStart = c.service_start;
  let endedOn = c.ended_on;
  if (status === "activo") {
    serviceStart = c.service_start ?? opts.serviceStart ?? null;
    if (!serviceStart || !isDate(serviceStart)) return { ok: false, error: "Indica la fecha en que inicia el servicio." };
    endedOn = null;
  }
  if (status === "baja") {
    endedOn = opts.endedOn ?? todayMx();
    if (!isDate(endedOn)) return { ok: false, error: "Fecha de baja inválida." };
  }
  const reason = clean(opts.reason, 300);
  db.transaction(() => {
    db.prepare("UPDATE clients SET status = ?, service_start = ?, ended_on = ?, updated_at = ? WHERE id = ?")
      .run(status, serviceStart, endedOn, nowIso(), id);
    audit(db, actor, {
      action: "estado", entityType: "cliente", entityId: id, clientId: id,
      summary: `Cambió a ${c.name} de «${CLIENT_STATUS_LABEL[c.status]}» a «${CLIENT_STATUS_LABEL[status]}»` +
        (status === "activo" && !c.service_start ? `, servicio desde ${serviceStart}` : "") +
        (status === "baja" ? `, baja el ${endedOn}` : "") +
        (reason ? `. Motivo: ${reason}` : ""),
    });
  })();
  return { ok: true };
}
