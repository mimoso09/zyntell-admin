/**
 * collection-message.ts — «Mensaje de cobro listo»: texto amable para mandar
 * por WhatsApp al cliente con lo que debe, listo para copiar o abrir en WhatsApp.
 */

import type { ChargeRow } from "./billing";
import { remaining } from "./billing";
import { fmtMoney } from "./money";
import type { Settings } from "./settings";
import { daysBetween, fmtDate } from "./time";

export interface MessageInput {
  clientName: string;
  contactName: string | null;
  charges: ChargeRow[];
  today: string;
  settings: Pick<Settings, "companyName" | "companyWhatsapp" | "paymentInstructions">;
}

/** Cobros que conviene incluir: con saldo y con fecha (vencidos o que vencen en los próximos 10 días). */
export function chargesToCollect(charges: ChargeRow[], today: string): ChargeRow[] {
  return charges
    .filter((c) => !c.cancelled_at && remaining(c) > 0 && c.due_date && daysBetween(today, c.due_date) <= 10)
    .sort((a, b) => (a.due_date! < b.due_date! ? -1 : 1));
}

export function collectionMessage(m: MessageInput): string | null {
  const items = chargesToCollect(m.charges, m.today);
  if (items.length === 0) return null;
  const firstName = (m.contactName ?? "").trim().split(/\s+/)[0];
  const hello = firstName ? `Hola, ${firstName}. ` : "Hola. ";
  const overdue = items.filter((c) => c.due_date! < m.today);
  const total = items.reduce((s, c) => s + remaining(c), 0);

  const lines: string[] = [];
  lines.push(`${hello}Te saluda el equipo de ${m.settings.companyName}.`);
  lines.push("");
  if (overdue.length > 0) {
    lines.push(`Te compartimos el saldo pendiente del asistente de WhatsApp de ${m.clientName}:`);
  } else {
    lines.push(`Te recordamos el próximo pago del asistente de WhatsApp de ${m.clientName}:`);
  }
  lines.push("");
  for (const c of items) {
    const left = remaining(c);
    const partial = left < c.amount_cents ? ` (resta de ${fmtMoney(c.amount_cents)})` : "";
    const when = c.due_date! < m.today ? `venció el ${fmtDate(c.due_date)}` : c.due_date === m.today ? "vence hoy" : `vence el ${fmtDate(c.due_date)}`;
    lines.push(`• ${c.concept}: ${fmtMoney(left)}${partial}, ${when}`);
  }
  if (items.length > 1) {
    lines.push("");
    lines.push(`Total: ${fmtMoney(total)}`);
  }
  if (m.settings.paymentInstructions.trim()) {
    lines.push("");
    lines.push(m.settings.paymentInstructions.trim());
  }
  lines.push("");
  lines.push("Cuando realices el pago, por favor envíanos tu comprobante por este medio. Si ya lo hiciste, ignora este mensaje y ¡gracias!");
  lines.push("");
  lines.push(`${m.settings.companyName} · ${m.settings.companyWhatsapp}`);
  return lines.join("\n");
}

/** Liga de WhatsApp con el texto ya escrito (número de México de 10 dígitos). */
export function whatsappLink(phone: string | null, text: string): string | null {
  const digits = (phone ?? "").replace(/\D/g, "");
  let intl: string | null = null;
  if (digits.length === 10) intl = `52${digits}`;
  else if (digits.length === 12 && digits.startsWith("52")) intl = digits;
  else if (digits.length === 13 && digits.startsWith("521")) intl = `52${digits.slice(3)}`;
  if (!intl) return null;
  return `https://wa.me/${intl}?text=${encodeURIComponent(text)}`;
}
