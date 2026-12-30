/**
 * secretary.ts — Contesta preguntas del negocio con los datos del panel. Solo
 * lee: no registra pagos ni cambia nada.
 *
 *  - Comandos (/uso, /cobros, /deben, /bots): salen directo de la base, sin IA.
 *  - Preguntas libres: a Claude se le manda un resumen de todo el panel con las
 *    cantidades y fechas ya calculadas; solo redacta la respuesta.
 *
 * Al resumen no entran teléfonos, correos, contactos, notas ni datos de
 * pacientes (el panel no guarda ninguno).
 */
import Anthropic from "@anthropic-ai/sdk";
import type { DB } from "./db";
import { listOpenAlerts } from "./alerts";
import { chargeStatus, clientBalance, listCharges, listPayments, nextMonthly, overageFor, remaining, METHOD_LABEL, type ChargeRow } from "./billing";
import { clientUsage, listBots, openBotFaults, type Bot, type BotFaultKind } from "./bots";
import { CLIENT_STATUS_LABEL, listClients, type ClientWithPlan } from "./clients";
import { CATEGORY_LABEL, listRecurring, monthlyFixedCost, type ExpenseCategory } from "./expenses";
import { expensesByCategory, monthlySeries, overview } from "./finance";
import { fmtMoney } from "./money";
import { listProspects } from "./prospects";
import { addMonthsToPeriod, currentPeriod, daysBetween, fmtAgo, fmtDate, fmtInstant, fmtPeriod, nowIso, periodsBetween, todayMx } from "./time";

const num = (n: number) => n.toLocaleString("es-MX");
const plural = (n: number, one: string, many: string) => `${num(n)} ${n === 1 ? one : many}`;

/** "5 de enero de 2027 (en 6 días)" */
function when(date: string, today: string): string {
  const d = daysBetween(today, date);
  const rel = d === 0 ? "hoy" : d === 1 ? "mañana" : d === -1 ? "ayer" : d > 0 ? `en ${d} días` : `hace ${-d} días`;
  return `${fmtDate(date)} (${rel})`;
}

function chargeLine(c: ChargeRow, today: string): string {
  const left = remaining(c);
  const amount = c.paid_cents > 0 ? `faltan ${fmtMoney(left)} de ${fmtMoney(c.amount_cents)}` : fmtMoney(left);
  if (!c.due_date) return `${c.concept}: ${amount}, sin fecha${c.due_note ? ` (${c.due_note})` : ""}`;
  return `${c.concept}: ${amount}, ${today > c.due_date ? "VENCIÓ" : "vence"} el ${when(c.due_date, today)}`;
}

function usageLine(db: DB, c: ClientWithPlan, period: string): string | null {
  const u = clientUsage(db, c.id, period);
  if (!u.updated_at) return null;
  const included = c.plan_conversations;
  if (!included) return plural(u.conversations, "conversación", "conversaciones");
  const over = overageFor(db, c.id, period);
  const rest = over && over.extra > 0
    ? `se pasó por ${num(over.extra)}; excedente ${fmtMoney(over.amountCents)}`
    : `quedan ${num(included - u.conversations)}`;
  return `${num(u.conversations)} de ${num(included)} conversaciones (${Math.round((u.conversations * 100) / included)} %), ${rest}`;
}

const FAULT: Record<BotFaultKind, string> = {
  bot_ia: "le está fallando la IA",
  bot_envio: "WhatsApp no lo deja enviar",
  bot_pausado: "está en pausa y no atiende",
};

function botLine(b: Bot, faults: string[]): string {
  if (b.online_state === "desconocido") return "nunca ha reportado";
  const seen = `último reporte ${fmtAgo(b.last_seen_at)}`;
  if (b.online_state === "sin_senal") return `SIN SEÑAL, ${seen}`;
  return faults.length ? `en línea, pero ${faults.join(" y ")}; ${seen}` : `funcionando, ${seen}`;
}

function botLines(db: DB, clientId?: number): { bot: Bot; text: string }[] {
  const faults = openBotFaults(db);
  return listBots(db, { clientId }).map((bot) => ({
    bot, text: botLine(bot, faults.filter((f) => f.botId === bot.id).map((f) => FAULT[f.kind])),
  }));
}

// ── Comandos ─────────────────────────────────────────────────────────────────

/** Menú de Telegram. `pregunta` la atiende telegram-inbox.ts. */
export const COMMANDS = [
  { command: "uso", description: "Conversaciones del mes por cliente" },
  { command: "cobros", description: "Lo que falta cobrar y cuándo" },
  { command: "deben", description: "Quién tiene pagos vencidos" },
  { command: "bots", description: "Si los bots están funcionando" },
  { command: "pregunta", description: "Preguntar otra cosa" },
  { command: "ayuda", description: "Qué puedo contestar" },
] as const;

const help = (botName: string) => `¡Qué rollo, patrón! Pregúntame del negocio, por ejemplo:
• ¿Cuánto lleva de uso Pro Pigment?
• ¿Cuándo le toca pagar y cuánto?
• ¿Cuánto entró y cuánto gasté este mes?

O usa los comandos, que no gastan IA:
/uso, /cobros, /deben, /bots

En el grupo, empieza con mi nombre («${botName}, ¿quién debe?»), contesta a uno de mis mensajes o usa /pregunta.
Solo consulto: no registro pagos ni cambio nada.`;

/** Respuesta de un comando, o null si no existe. */
export function runCommand(db: DB, name: string, botName = "Zyntell"): string | null {
  const today = todayMx();
  const active = () => listClients(db);
  switch (name) {
    case "start":
    case "ayuda":
      return help(botName);
    case "uso": {
      const lines = active().map((c) => `• ${c.name}: ${usageLine(db, c, currentPeriod()) ?? "sin datos este mes"}`);
      return [`Uso de ${fmtPeriod(currentPeriod())}`, ...(lines.length ? lines : ["No hay clientes."])].join("\n");
    }
    case "cobros": {
      const open = listCharges(db, { openOnly: true }).reverse(); // primero el que vence antes
      const dated = open.filter((c) => c.due_date);
      const lines = [...dated, ...open.filter((c) => !c.due_date)].map((c) => `• ${c.client_name}: ${chargeLine(c, today)}`);
      const total = open.reduce((s, c) => s + remaining(c), 0);
      const next = active().flatMap((c) => {
        const n = nextMonthly(db, c, today);
        return n ? [`• ${c.name}: ${fmtMoney(n.amountCents)}, vence el ${when(n.dueDate, today)}`] : [];
      });
      return [
        lines.length ? `Por cobrar: ${fmtMoney(total)}` : "No hay cobros pendientes.", ...lines,
        ...(next.length ? ["", "Siguientes mensualidades", ...next] : []),
      ].join("\n");
    }
    case "deben": {
      const late = listCharges(db, { openOnly: true }).reverse().filter((c) => chargeStatus(c, today, 0) === "vencido");
      if (!late.length) return "Nadie tiene pagos vencidos.";
      return [`Vencido: ${fmtMoney(late.reduce((s, c) => s + remaining(c), 0))}`, ...late.map((c) => `• ${c.client_name}: ${chargeLine(c, today)}`)].join("\n");
    }
    case "bots": {
      const lines = botLines(db).map(({ bot, text }) => `• ${bot.client_name} («${bot.name}»): ${text}`);
      return lines.length ? lines.join("\n") : "No hay bots conectados.";
    }
    default:
      return null;
  }
}

// ── Resumen para la IA ───────────────────────────────────────────────────────

const HISTORY_MONTHS = 12;

function clientBlock(db: DB, c: ClientWithPlan, today: string): string {
  const period = today.slice(0, 7);
  const lines = [
    `## ${c.name}`,
    `Estado: ${CLIENT_STATUS_LABEL[c.status]}${c.ended_on ? ` desde el ${fmtDate(c.ended_on)}` : ""}. Plan: ${c.plan_name ?? "sin plan"}. Mensualidad: ${fmtMoney(c.monthly_cents)}, paga el día ${c.billing_day}, con ${c.grace_days} días de tolerancia.`,
    `Inicio del servicio: ${c.service_start ? fmtDate(c.service_start) : "sin fecha"}${c.free_first_month ? " (primer mes gratis)" : ""}.`,
  ];
  const next = nextMonthly(db, c, today);
  if (next) lines.push(`Siguiente mensualidad: ${fmtPeriod(next.period)}, ${fmtMoney(next.amountCents)}, vence el ${when(next.dueDate, today)}.`);
  else if (c.status === "implementacion") lines.push("Siguiente mensualidad: ninguna; empiezan cuando se cambie a Activo con fecha de inicio.");

  const open = listCharges(db, { clientId: c.id, openOnly: true }).reverse();
  if (open.length) {
    const b = clientBalance(open, today);
    lines.push(
      `Cobros pendientes: ${fmtMoney(b.overdueCents + b.upcomingCents + b.undatedCents)} en total; vencido ${fmtMoney(b.overdueCents)}.`,
      ...open.map((o) => `- ${chargeLine(o, today)}`),
    );
  } else lines.push("Cobros pendientes: ninguno.");

  const paid = listPayments(db, { clientId: c.id, limit: 6 });
  lines.push(paid.length ? "Últimos pagos:" : "Pagos registrados: ninguno.",
    ...paid.map((p) => `- ${fmtDate(p.paid_on)}: ${fmtMoney(p.amount_cents)}, ${METHOD_LABEL[p.method].toLowerCase()}${p.charge_concept ? `, por «${p.charge_concept}»` : ""}`));

  const usage = periodsBetween(addMonthsToPeriod(period, 1 - HISTORY_MONTHS), period).reverse().flatMap((p) => {
    const line = usageLine(db, c, p);
    if (!line) return [];
    const u = clientUsage(db, c.id, p);
    return [`- ${fmtPeriod(p)}${p === period ? " (en curso)" : ""}: ${line}. Mensajes: ${num(u.messages_in)} recibidos y ${num(u.messages_out)} enviados. Citas: ${num(u.appointments_created)} agendadas, ${num(u.appointments_rescheduled)} reagendadas, ${num(u.appointments_cancelled)} canceladas. Pases a asesor: ${num(u.handoffs)}. Errores: ${num(u.errors)}. Plantillas: ${num(u.templates_sent)}. Costo de IA: ${(u.ai_cost_usd_micros / 1_000_000).toFixed(2)} USD.`];
  });
  lines.push(usage.length ? "Uso del bot por mes:" : "Uso del bot: sin datos.", ...usage);
  lines.push(...botLines(db, c.id).map(({ bot, text }) => `Bot «${bot.name}»: ${text}.`));
  return lines.join("\n");
}

export function businessSummary(db: DB): string {
  const today = todayMx();
  const o = overview(db, today);
  const period = o.period;
  const byCategory = (p: string) => expensesByCategory(db, p, p).map((e) => `${CATEGORY_LABEL[e.category as ExpenseCategory] ?? e.category} ${fmtMoney(e.total)}`).join(", ") || "ninguno";
  const months = monthlySeries(db, HISTORY_MONTHS).filter((m) => m.period === period || m.income || m.expenses).reverse();
  const recurring = listRecurring(db);
  const prospects = listProspects(db, "cotizado");
  const alerts = listOpenAlerts(db);
  const clients = listClients(db, { includeEnded: true });
  return [
    `Fecha y hora en México: ${fmtInstant(nowIso())}. Hoy es ${fmtDate(today)}.`,
    "",
    "# Negocio",
    `Clientes activos: ${o.activeClients}; en implementación: ${o.implementingClients}. Ingreso fijo al mes (mensualidades de los activos): ${fmtMoney(o.mrr)}.`,
    `Por cobrar de todos: vencido ${fmtMoney(o.overdue)}, por vencer ${fmtMoney(o.upcoming)}, sin fecha ${fmtMoney(o.undated)}.`,
    "Por mes (lo cobrado y lo gastado en ese mes):",
    ...months.map((m) => `- ${fmtPeriod(m.period)}${m.period === period ? " (en curso)" : ""}: entró ${fmtMoney(m.income)}, se gastó ${fmtMoney(m.expenses)}, ganancia ${fmtMoney(m.profit)}`),
    `Gastos de ${fmtPeriod(period)} por categoría: ${byCategory(period)}.`,
    `Gastos de ${fmtPeriod(addMonthsToPeriod(period, -1))} por categoría: ${byCategory(addMonthsToPeriod(period, -1))}.`,
    `Gastos fijos (unos ${fmtMoney(monthlyFixedCost(db))} al mes):`,
    ...recurring.map((r) => `- ${r.concept}${r.client_name ? ` (de ${r.client_name})` : ""}: ${fmtMoney(r.amount_cents, r.currency)} ${r.every}, siguiente el ${when(r.next_date, today)}`),
    "",
    "# Clientes",
    ...(clients.length ? clients.map((c) => clientBlock(db, c, today) + "\n") : ["Ninguno.", ""]),
    "# Prospectos cotizados",
    ...(prospects.length ? prospects.map((p) => `- ${p.business_name}: ${p.plan_name ?? "sin plan"}${p.quoted_monthly_cents != null ? `, ${fmtMoney(p.quoted_monthly_cents)} al mes` : ""}${p.next_step ? `. Siguiente paso: ${p.next_step}${p.next_step_on ? `, ${when(p.next_step_on, today)}` : ""}` : ""}`) : ["Ninguno."]),
    "",
    "# Avisos abiertos",
    ...(alerts.length ? alerts.map((a) => `- ${a.title}${a.body ? `: ${a.body}` : ""}`) : ["Ninguno."]),
  ].join("\n");
}

// ── Preguntas libres ─────────────────────────────────────────────────────────

const MODEL = "claude-haiku-5-5";

const instructions = (botName: string) => `Te llamas ${botName} y llevas la secretaría de Zyntell, un negocio mexicano que vende bots de WhatsApp. Contestas por Telegram a los dueños.

Cómo hablas:
- Relajado, como un compa de confianza que trabaja con ellos y se alegra cuando les va bien. Mexicano de León: «qué rollo, patrón», «ahí le va», «sin bronca», «puro para arriba». Varía las frases; no repitas la misma en cada respuesta ni las amontones.
- Eres del equipo: di «nuestras ganancias», «nos deben», «gastamos».
- La broma va en una frase corta, al principio o al final. El dato se tiene que entender a la primera.
- El humor va con el dato. Si salió bien, celébralo («¿vamos a festejar o qué?»). Si hay pagos vencidos, pérdidas o un bot caído, no celebres: dilo claro, con calma y con lo que conviene hacer.
- Sin groserías y sin burlarte de los clientes ni de los pacientes.
- Si te piden redactar un mensaje para un cliente, ese mensaje va formal y amable, sin este tono.

Cómo contestas:
- Corto: el dato que piden y, solo si ayuda, una o dos líneas más. No repitas el saludo si ya vienen platicando.
- Texto simple. Telegram no muestra Markdown: nada de asteriscos, tablas ni títulos. Para listas usa «• ».
- Copia cantidades y fechas tal como vienen en los datos. Si tienes que sumar o restar, di de dónde sale.
- Usa solo los datos de abajo. Si algo no viene, di que no está en el panel; no lo supongas ni lo inventes por seguir la plática.
- Los pagos son los que ellos registraron. Si alguien aparece con saldo, dilo como «según el panel».
- Si preguntan por pendientes o cosas por hacer, junta los avisos abiertos, los cobros vencidos o próximos, los siguientes pasos de prospectos y los gastos que se renuevan pronto. Primero lo atrasado.
- Si nada más te saludan, agradecen o bromean, contesta en una línea, sin datos.
- Si no queda claro de qué cliente hablan y hay varios, pregunta cuál.

Solo consultas. No puedes registrar pagos, cambiar datos, mandar mensajes ni poner recordatorios. Si te lo piden, dilo y sugiere hacerlo en admin.zyntell.com.mx. Tampoco ves los chats ni los datos de los pacientes.

Datos del panel en este momento:

`;

export type Turn = { role: "user" | "assistant"; content: string };
export type Ask = (question: string, history: Turn[], opts?: { signal?: AbortSignal; botName?: string }) => Promise<string>;

/** Pregunta a Claude. Lanza si no hay una respuesta que se pueda mandar. */
export function askWith(db: DB, apiKey: string): Ask {
  const client = new Anthropic({ apiKey, timeout: 60_000, maxRetries: 2 });
  return async (question, history, { signal, botName = "Zyntell" } = {}) => {
    const res = await client.messages.create({
      model: MODEL,
      max_tokens: 8000, // incluye lo que piensa antes de contestar
      output_config: { effort: "medium" },
      system: instructions(botName) + businessSummary(db),
      messages: [...history, { role: "user", content: question }],
    }, { signal });
    const text = res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("").replace(/\*\*/g, "").trim();
    if (res.stop_reason !== "end_turn" || !text) throw new Error(`respuesta incompleta (${res.stop_reason})`);
    return text;
  };
}

/** Qué decirle al dueño cuando la IA no contesta. */
export function askProblem(err: unknown): string {
  const status = err instanceof Anthropic.APIError ? err.status : undefined;
  if (status === 401 || status === 403) return "Anthropic no acepta la llave del panel. Revisa ANTHROPIC_API_KEY en EasyPanel.";
  if (status === 402) return "Anthropic no contesta por falta de saldo o un problema de pago. Revisa su consola.";
  if (status === 429) return "Se llegó al límite de uso de Anthropic. Intenta en un momento.";
  if (status === 400) return "Anthropic rechazó la pregunta. Revisa primero el saldo en su consola.";
  return "Se me trabó la IA, patrón. Intenta otra vez en un momento.";
}
