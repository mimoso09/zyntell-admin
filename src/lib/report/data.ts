/**
 * Datos del reporte mensual que se le manda al cliente. Solo uso del bot y su
 * plan: nada de costos internos, errores ni datos de pacientes.
 */
import type { DB } from "../db";
import { getClient } from "../clients";
import { clientUsage } from "../bots";
import { computeOverage, type Overage } from "../billing";
import { getSettings } from "../settings";
import { addMonthsToPeriod, currentPeriod, isPeriod, nowIso } from "../time";

export interface ReportData {
  clientName: string;
  planName: string | null;
  planConversations: number | null;
  planAdjustments: number | null;
  monthlyCents: number;
  period: string;
  inProgress: boolean;
  generatedAt: string;
  lastUpdate: string | null;
  hasData: boolean;
  usage: {
    conversations: number;
    messagesIn: number;
    messagesOut: number;
    appointmentsCreated: number;
    appointmentsCancelled: number;
    appointmentsRescheduled: number;
    handoffs: number;
    templatesSent: number;
  };
  history: { period: string; conversations: number; appointments: number }[];
  overage: Overage | null;
  company: { name: string; whatsapp: string; email: string };
}

export const HISTORY_MONTHS = 6;

export function reportData(db: DB, clientId: number, period: string): ReportData | null {
  if (!isPeriod(period) || period > currentPeriod()) return null;
  const c = getClient(db, clientId);
  if (!c) return null;
  const plan = c.plan_id
    ? (db.prepare("SELECT name, conversations, adjustments, overage_block, overage_block_cents FROM plans WHERE id = ?").get(c.plan_id) as
        | { name: string; conversations: number; adjustments: number; overage_block: number; overage_block_cents: number }
        | undefined)
    : undefined;
  const u = clientUsage(db, clientId, period);
  const history = Array.from({ length: HISTORY_MONTHS }, (_, i) => addMonthsToPeriod(period, i - (HISTORY_MONTHS - 1))).map((p) => {
    const h = clientUsage(db, clientId, p);
    return { period: p, conversations: h.conversations, appointments: h.appointments_created };
  });
  const s = getSettings(db);
  return {
    clientName: c.name,
    planName: plan?.name ?? null,
    planConversations: plan?.conversations ?? null,
    planAdjustments: plan?.adjustments ?? null,
    monthlyCents: c.monthly_cents,
    period,
    inProgress: period === currentPeriod(),
    generatedAt: nowIso(),
    lastUpdate: u.updated_at,
    hasData: u.updated_at !== null,
    usage: {
      conversations: u.conversations,
      messagesIn: u.messages_in,
      messagesOut: u.messages_out,
      appointmentsCreated: u.appointments_created,
      appointmentsCancelled: u.appointments_cancelled,
      appointmentsRescheduled: u.appointments_rescheduled,
      handoffs: u.handoffs,
      templatesSent: u.templates_sent,
    },
    history,
    overage: plan ? computeOverage(u.conversations, plan, period) : null,
    company: { name: s.companyName, whatsapp: s.companyWhatsapp, email: s.companyEmail },
  };
}

/** Nombre de archivo: "Reporte Zyntell - Pro Pigment Luxxe - 2026-11.pdf" */
export function reportFilename(d: Pick<ReportData, "clientName" | "period">): string {
  const name = d.clientName.replace(/[\\/:*?"<>|\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60) || "Cliente";
  return `Reporte Zyntell - ${name} - ${d.period}.pdf`;
}
