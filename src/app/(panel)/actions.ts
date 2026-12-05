"use server";

/**
 * Acciones del panel. Todas revisan la sesión (con 2FA) antes de tocar algo,
 * aunque la página ya lo haya hecho: una acción se puede llamar directo.
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { getDb } from "@/lib/db";
import type { FormState } from "@/components/forms";
import { requireUser, THEME_COOKIE } from "@/lib/server/session";
import { bool, date, id, int, money, optStr, str } from "@/lib/server/form";
import {
  addCharge, addOverageCharge, cancelCharge, CHARGE_KINDS, PAYMENT_METHODS, recordPayment, updateCharge, voidPayment,
  type ChargeKind, type PaymentMethod,
} from "@/lib/billing";
import { CLIENT_STATUSES, createClient, setClientStatus, updateClient, type ClientInput, type ClientStatus } from "@/lib/clients";
import {
  addExpense, addRecurring, deleteExpense, EXPENSE_CATEGORIES, updateExpense, updateRecurring,
  type Currency, type ExpenseCategory, type ExpenseInput, type RecurringInput,
} from "@/lib/expenses";
import { createProspect, markLost, reopenProspect, updateProspect, winProspect, type ImplementationSplit, type ProspectInput } from "@/lib/prospects";
import { createBot, revokeBot, rotateBotToken } from "@/lib/bots";
import { archiveDocument, DOC_KINDS, uploadDocument, type DocKind } from "@/lib/documents";
import { markAllSeen, sendTelegram, telegramConfig } from "@/lib/alerts";
import { getSettings, setSetting } from "@/lib/settings";
import { updatePlan } from "@/lib/plans";
import { audit } from "@/lib/audit";
import {
  changePassword, createInvite, deleteSessionByHash, getUser, regenerateRecoveryCodes, resetUserTotp, setUserDisabled,
} from "@/lib/auth";
import { todayMx } from "@/lib/time";

const ok = (msg: string, data?: Record<string, unknown>): FormState => ({ ok: msg, at: Date.now(), data });
const fail = (error: string): FormState => ({ error, at: Date.now() });
function done() {
  revalidatePath("/", "layout");
}

// ── Clientes ─────────────────────────────────────────────────────────────────

function clientInput(fd: FormData): ClientInput | string {
  const monthly = money(fd, "monthly");
  if (monthly === null || Number.isNaN(monthly)) return "Escribe la mensualidad (ej. 1699).";
  const billingDay = int(fd, "billing_day") ?? 5;
  const graceDays = int(fd, "grace_days") ?? 10;
  const term = int(fd, "term_months");
  const start = date(fd, "service_start");
  if (start === "invalida") return "Fecha de inicio inválida.";
  return {
    name: str(fd, "name", 120), businessType: optStr(fd, "business_type", 80), contactName: optStr(fd, "contact_name", 120),
    contactPhone: optStr(fd, "contact_phone", 40), contactEmail: optStr(fd, "contact_email", 160), botDomain: optStr(fd, "bot_domain", 160),
    planId: id(fd, "plan_id"), monthlyCents: monthly, serviceStart: start, termMonths: term,
    freeFirstMonth: bool(fd, "free_first_month"), billingDay, graceDays, notes: optStr(fd, "notes", 4000),
  };
}

export async function createClientAction(_: FormState, fd: FormData): Promise<FormState> {
  const { actor } = await requireUser();
  const i = clientInput(fd);
  if (typeof i === "string") return fail(i);
  const r = createClient(getDb(), actor, i, { status: "implementacion" });
  if (!r.ok) return fail(r.error);
  done();
  redirect(`/clientes/${r.id}`);
}

export async function updateClientAction(clientId: number, _: FormState, fd: FormData): Promise<FormState> {
  const { actor } = await requireUser();
  const i = clientInput(fd);
  if (typeof i === "string") return fail(i);
  const r = updateClient(getDb(), actor, clientId, i);
  if (!r.ok) return fail(r.error);
  done();
  redirect(`/clientes/${clientId}`);
}

export async function setClientStatusAction(clientId: number, _: FormState, fd: FormData): Promise<FormState> {
  const { actor } = await requireUser();
  const status = str(fd, "status") as ClientStatus;
  if (!CLIENT_STATUSES.includes(status)) return fail("Estado inválido.");
  const start = date(fd, "service_start");
  const ended = date(fd, "ended_on");
  if (start === "invalida" || ended === "invalida") return fail("Fecha inválida.");
  const r = setClientStatus(getDb(), actor, clientId, status, { serviceStart: start, endedOn: ended, reason: optStr(fd, "reason", 300) });
  if (!r.ok) return fail(r.error);
  done();
  return ok("Estado actualizado.");
}

// ── Cobros y pagos ───────────────────────────────────────────────────────────

export async function addChargeAction(clientId: number, _: FormState, fd: FormData): Promise<FormState> {
  const { actor } = await requireUser();
  const kind = str(fd, "kind") as ChargeKind;
  if (!CHARGE_KINDS.includes(kind)) return fail("Tipo de cobro inválido.");
  const amount = money(fd, "amount");
  if (amount === null || Number.isNaN(amount)) return fail("Escribe el monto.");
  const due = date(fd, "due_date");
  if (due === "invalida") return fail("Fecha inválida.");
  const r = addCharge(getDb(), actor, { clientId, kind, concept: str(fd, "concept", 160), amountCents: amount, dueDate: due, dueNote: due ? null : optStr(fd, "due_note", 80) });
  if (!r.ok) return fail(r.error);
  done();
  return ok("Cobro agregado.");
}

export async function updateChargeAction(chargeId: number, _: FormState, fd: FormData): Promise<FormState> {
  const { actor } = await requireUser();
  const amount = money(fd, "amount");
  if (amount === null || Number.isNaN(amount)) return fail("Escribe el monto.");
  const due = date(fd, "due_date");
  if (due === "invalida") return fail("Fecha inválida.");
  const r = updateCharge(getDb(), actor, chargeId, { concept: str(fd, "concept", 160), amountCents: amount, dueDate: due, dueNote: due ? null : optStr(fd, "due_note", 80) });
  if (!r.ok) return fail(r.error);
  done();
  return ok("Cobro actualizado.");
}

export async function cancelChargeAction(chargeId: number, _: FormState, fd: FormData): Promise<FormState> {
  const { actor } = await requireUser();
  const r = cancelCharge(getDb(), actor, chargeId, str(fd, "reason", 300));
  if (!r.ok) return fail(r.error);
  done();
  return ok("Cobro cancelado.");
}

export async function recordPaymentAction(chargeId: number, _: FormState, fd: FormData): Promise<FormState> {
  const { actor } = await requireUser();
  const db = getDb();
  const amount = money(fd, "amount");
  if (amount === null || Number.isNaN(amount)) return fail("Escribe el monto pagado.");
  const paidOn = date(fd, "paid_on") ?? todayMx();
  if (paidOn === "invalida") return fail("Fecha inválida.");
  const method = str(fd, "method") as PaymentMethod;
  if (!PAYMENT_METHODS.includes(method)) return fail("Elige la forma de pago.");
  const r = recordPayment(db, actor, { chargeId, amountCents: amount, paidOn, method, reference: optStr(fd, "reference", 120), notes: optStr(fd, "notes", 500) });
  if (!r.ok) return fail(r.error);
  const file = fd.get("receipt");
  let note = "";
  if (file instanceof File && file.size > 0) {
    const clientId = (db.prepare("SELECT client_id FROM payments WHERE id = ?").get(r.id) as { client_id: number }).client_id;
    const up = await uploadDocument(db, actor, {
      clientId, kind: "comprobante", title: `Comprobante de pago ${paidOn}`, filename: file.name, data: Buffer.from(await file.arrayBuffer()), paymentId: r.id,
    });
    note = up.ok ? " Comprobante guardado." : ` El pago quedó registrado, pero el comprobante no se guardó: ${up.error}`;
  }
  done();
  return ok(`Pago registrado.${note}`);
}

export async function voidPaymentAction(paymentId: number, _: FormState, fd: FormData): Promise<FormState> {
  const { actor } = await requireUser();
  const r = voidPayment(getDb(), actor, paymentId, str(fd, "reason", 300));
  if (!r.ok) return fail(r.error);
  done();
  return ok("Pago anulado.");
}

export async function addOverageAction(clientId: number, period: string, _: FormState): Promise<FormState> {
  const { actor } = await requireUser();
  const r = addOverageCharge(getDb(), actor, clientId, period);
  if (!r.ok) return fail(r.error);
  done();
  return ok("Excedente agregado como cobro.");
}

// ── Gastos ───────────────────────────────────────────────────────────────────

function expenseInput(fd: FormData): ExpenseInput | string {
  const amount = money(fd, "amount");
  if (amount === null || Number.isNaN(amount)) return "Escribe el monto.";
  const spentOn = date(fd, "spent_on");
  if (!spentOn || spentOn === "invalida") return "Fecha inválida.";
  return {
    clientId: id(fd, "client_id"), category: str(fd, "category") as ExpenseCategory, concept: str(fd, "concept", 160), spentOn,
    amountCents: amount, currency: (str(fd, "currency") || "MXN") as Currency, notes: optStr(fd, "notes", 500),
  };
}

export async function addExpenseAction(_: FormState, fd: FormData): Promise<FormState> {
  const { actor } = await requireUser();
  const i = expenseInput(fd);
  if (typeof i === "string") return fail(i);
  const r = addExpense(getDb(), actor, i);
  if (!r.ok) return fail(r.error);
  done();
  return ok("Gasto registrado.");
}

export async function updateExpenseAction(expenseId: number, _: FormState, fd: FormData): Promise<FormState> {
  const { actor } = await requireUser();
  const i = expenseInput(fd);
  if (typeof i === "string") return fail(i);
  const r = updateExpense(getDb(), actor, expenseId, i);
  if (!r.ok) return fail(r.error);
  done();
  return ok("Gasto actualizado.");
}

export async function deleteExpenseAction(expenseId: number, _: FormState): Promise<FormState> {
  const { actor } = await requireUser();
  const r = deleteExpense(getDb(), actor, expenseId);
  if (!r.ok) return fail(r.error);
  done();
  return ok("Gasto borrado.");
}

function recurringInput(fd: FormData): RecurringInput | string {
  const amount = money(fd, "amount");
  if (amount === null || Number.isNaN(amount)) return "Escribe el monto.";
  const next = date(fd, "next_date");
  if (!next || next === "invalida") return "Fecha del próximo cargo inválida.";
  const every = str(fd, "every");
  return {
    clientId: id(fd, "client_id"), category: str(fd, "category") as ExpenseCategory, concept: str(fd, "concept", 160), amountCents: amount,
    currency: (str(fd, "currency") || "MXN") as Currency, every: every === "anual" ? "anual" : "mensual", nextDate: next, notes: optStr(fd, "notes", 500),
  };
}

export async function addRecurringAction(_: FormState, fd: FormData): Promise<FormState> {
  const { actor } = await requireUser();
  const i = recurringInput(fd);
  if (typeof i === "string") return fail(i);
  if (!EXPENSE_CATEGORIES.includes(i.category)) return fail("Categoría inválida.");
  const r = addRecurring(getDb(), actor, i);
  if (!r.ok) return fail(r.error);
  done();
  return ok("Gasto fijo agregado. Se registrará solo cuando llegue su fecha.");
}

export async function updateRecurringAction(recurringId: number, _: FormState, fd: FormData): Promise<FormState> {
  const { actor } = await requireUser();
  const i = recurringInput(fd);
  if (typeof i === "string") return fail(i);
  const r = updateRecurring(getDb(), actor, recurringId, { ...i, active: bool(fd, "active") });
  if (!r.ok) return fail(r.error);
  done();
  return ok("Gasto fijo actualizado.");
}

// ── Prospectos ───────────────────────────────────────────────────────────────

function prospectInput(fd: FormData): ProspectInput | string {
  const m = money(fd, "quoted_monthly");
  const im = money(fd, "quoted_implementation");
  if (Number.isNaN(m) || Number.isNaN(im)) return "Monto cotizado inválido.";
  const q = date(fd, "quoted_on");
  const n = date(fd, "next_step_on");
  if (q === "invalida" || n === "invalida") return "Fecha inválida.";
  return {
    businessName: str(fd, "business_name", 120), businessType: optStr(fd, "business_type", 80), contactName: optStr(fd, "contact_name", 120),
    contactPhone: optStr(fd, "contact_phone", 40), contactEmail: optStr(fd, "contact_email", 160), planId: id(fd, "plan_id"),
    quotedMonthlyCents: m, quotedImplementationCents: im, quotedOn: q, nextStep: optStr(fd, "next_step", 200), nextStepOn: n,
    notes: optStr(fd, "notes", 4000),
  };
}

export async function createProspectAction(_: FormState, fd: FormData): Promise<FormState> {
  const { actor } = await requireUser();
  const i = prospectInput(fd);
  if (typeof i === "string") return fail(i);
  const r = createProspect(getDb(), actor, i);
  if (!r.ok) return fail(r.error);
  done();
  redirect(`/prospectos/${r.id}`);
}

export async function updateProspectAction(prospectId: number, _: FormState, fd: FormData): Promise<FormState> {
  const { actor } = await requireUser();
  const i = prospectInput(fd);
  if (typeof i === "string") return fail(i);
  const r = updateProspect(getDb(), actor, prospectId, i);
  if (!r.ok) return fail(r.error);
  done();
  return ok("Prospecto actualizado.");
}

export async function lostProspectAction(prospectId: number, _: FormState, fd: FormData): Promise<FormState> {
  const { actor } = await requireUser();
  const r = markLost(getDb(), actor, prospectId, str(fd, "reason", 300));
  if (!r.ok) return fail(r.error);
  done();
  return ok("Marcado como perdido.");
}

export async function reopenProspectAction(prospectId: number, _: FormState): Promise<FormState> {
  const { actor } = await requireUser();
  const r = reopenProspect(getDb(), actor, prospectId);
  if (!r.ok) return fail(r.error);
  done();
  return ok("Prospecto reabierto.");
}

export async function winProspectAction(prospectId: number, _: FormState, fd: FormData): Promise<FormState> {
  const { actor } = await requireUser();
  const planId = id(fd, "plan_id");
  const monthly = money(fd, "monthly");
  const impl = money(fd, "implementation") ?? 0;
  if (!planId) return fail("Elige el plan contratado.");
  if (monthly === null || Number.isNaN(monthly) || Number.isNaN(impl)) return fail("Revisa los montos.");
  const firstDue = date(fd, "first_due") ?? todayMx();
  if (firstDue === "invalida") return fail("Fecha inválida.");
  const split = str(fd, "split") as ImplementationSplit;
  if (!["ninguno", "uno", "mitad"].includes(split)) return fail("Elige cómo se cobra la implementación.");
  const r = winProspect(getDb(), actor, prospectId, {
    planId, monthlyCents: monthly, implementationCents: impl, split, firstDue, freeFirstMonth: bool(fd, "free_first_month"),
    termMonths: int(fd, "term_months"), billingDay: int(fd, "billing_day") ?? 5, graceDays: int(fd, "grace_days") ?? 10, botDomain: optStr(fd, "bot_domain", 160),
  });
  if (!r.ok) return fail(r.error);
  done();
  redirect(`/clientes/${r.clientId}?ganado=1`);
}

// ── Bots ─────────────────────────────────────────────────────────────────────

export async function createBotAction(clientId: number, _: FormState, fd: FormData): Promise<FormState> {
  const { actor } = await requireUser();
  const r = createBot(getDb(), actor, clientId, str(fd, "name", 80));
  if (!r.ok) return fail(r.error);
  done();
  return ok("Bot conectado. Copia la llave ahora: no se volverá a mostrar.", { token: r.token });
}

export async function rotateBotAction(botId: number, _: FormState): Promise<FormState> {
  const { actor } = await requireUser();
  const r = rotateBotToken(getDb(), actor, botId);
  if (!r.ok) return fail(r.error);
  done();
  return ok("Llave nueva creada. La anterior ya no sirve: cámbiala en EasyPanel.", { token: r.token });
}

export async function revokeBotAction(botId: number, _: FormState): Promise<FormState> {
  const { actor } = await requireUser();
  const r = revokeBot(getDb(), actor, botId);
  if (!r.ok) return fail(r.error);
  done();
  return ok("Bot desconectado.");
}

// ── Documentos ───────────────────────────────────────────────────────────────

export async function uploadDocumentAction(clientId: number, _: FormState, fd: FormData): Promise<FormState> {
  const { actor } = await requireUser();
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) return fail("Elige un archivo.");
  const kind = str(fd, "kind") as DocKind;
  if (!DOC_KINDS.includes(kind)) return fail("Elige el tipo de documento.");
  const r = await uploadDocument(getDb(), actor, { clientId, kind, title: str(fd, "title", 120), filename: file.name, data: Buffer.from(await file.arrayBuffer()) });
  if (!r.ok) return fail(r.error);
  done();
  return ok("Documento guardado.");
}

export async function archiveDocumentAction(documentId: number, _: FormState): Promise<FormState> {
  const { actor } = await requireUser();
  const r = archiveDocument(getDb(), actor, documentId);
  if (!r.ok) return fail(r.error);
  done();
  return ok("Documento archivado.");
}

// ── Avisos ───────────────────────────────────────────────────────────────────

export async function markAllSeenAction(): Promise<void> {
  await requireUser();
  markAllSeen(getDb());
  done();
}

export async function testTelegramAction(_: FormState): Promise<FormState> {
  await requireUser();
  const cfg = telegramConfig();
  if (!cfg) return fail("Faltan TELEGRAM_BOT_TOKEN y TELEGRAM_CHAT_ID en EasyPanel.");
  const r = await sendTelegram(cfg, "✅ <b>Prueba del panel de Zyntell</b>\nLos avisos llegarán a este chat.");
  return r.ok ? ok("Mensaje de prueba enviado. Revisa Telegram.") : fail(`Telegram respondió: ${r.error}`);
}

// ── Ajustes ──────────────────────────────────────────────────────────────────

export async function updateSettingsAction(_: FormState, fd: FormData): Promise<FormState> {
  const { actor } = await requireUser();
  const db = getDb();
  const before = getSettings(db);
  const rateRaw = str(fd, "usd_rate", 12);
  if (!/^\d{1,3}(\.\d{1,3})?$/.test(rateRaw)) return fail("Tipo de cambio inválido (ej. 18.25).");
  const [ent, dec = ""] = rateRaw.split(".");
  const rate = Number(ent) * 1000 + Number(dec.padEnd(3, "0"));
  const nums = { botOfflineMinutes: int(fd, "bot_offline_minutes"), dueSoonDays: int(fd, "due_soon_days"), renewalDays: int(fd, "renewal_days") };
  if (rate < 5000 || rate > 60000) return fail("El tipo de cambio parece incorrecto.");
  if (!nums.botOfflineMinutes || nums.botOfflineMinutes < 3 || nums.botOfflineMinutes > 240) return fail("Minutos sin señal: de 3 a 240.");
  if (nums.dueSoonDays === null || nums.dueSoonDays < 0 || nums.dueSoonDays > 15) return fail("Días de aviso de cobro: de 0 a 15.");
  if (nums.renewalDays === null || nums.renewalDays < 1 || nums.renewalDays > 60) return fail("Días de aviso de renovación: de 1 a 60.");
  db.transaction(() => {
    setSetting(db, "usdMxnRateMilli", rate);
    setSetting(db, "botOfflineMinutes", nums.botOfflineMinutes!);
    setSetting(db, "dueSoonDays", nums.dueSoonDays!);
    setSetting(db, "renewalDays", nums.renewalDays!);
    setSetting(db, "companyName", str(fd, "company_name", 80) || "Zyntell");
    setSetting(db, "companyWhatsapp", str(fd, "company_whatsapp", 40));
    setSetting(db, "companyEmail", str(fd, "company_email", 120));
    setSetting(db, "paymentInstructions", str(fd, "payment_instructions", 1000));
    const changed = rate !== before.usdMxnRateMilli ? `; tipo de cambio ${(before.usdMxnRateMilli / 1000).toFixed(2)} → ${(rate / 1000).toFixed(2)}` : "";
    audit(db, actor, { action: "editar", entityType: "ajuste", summary: `Actualizó los ajustes generales${changed}` });
  })();
  done();
  return ok("Ajustes guardados.");
}

export async function updatePlanAction(planId: number, _: FormState, fd: FormData): Promise<FormState> {
  const { actor } = await requireUser();
  const m = money(fd, "monthly"), im = money(fd, "implementation"), ob = money(fd, "overage_price");
  const conv = int(fd, "conversations"), adj = int(fd, "adjustments"), block = int(fd, "overage_block");
  if ([m, im, ob, conv, adj, block].some((v) => v === null || Number.isNaN(v))) return fail("Llena todos los campos con números.");
  const r = updatePlan(getDb(), actor, planId, {
    monthlyCents: m!, implementationCents: im!, conversations: conv!, adjustments: adj!, overageBlock: block!, overageBlockCents: ob!,
  });
  if (!r.ok) return fail(r.error);
  done();
  return ok("Plan actualizado. Los clientes actuales conservan su precio.");
}

export async function setThemeAction(theme: "light" | "dark" | "system"): Promise<void> {
  await requireUser();
  const c = await cookies();
  if (theme === "system") c.delete(THEME_COOKIE);
  else c.set(THEME_COOKIE, theme, { path: "/", sameSite: "lax", httpOnly: true, secure: process.env.NODE_ENV === "production", maxAge: 60 * 60 * 24 * 365 });
  done();
}

export async function inviteAction(_: FormState, fd: FormData): Promise<FormState> {
  const { actor } = await requireUser();
  const r = createInvite(getDb(), str(fd, "email", 200), actor);
  if (!r.ok) return fail(r.error);
  const base = (process.env.PUBLIC_URL || "https://admin.zyntell.com.mx").replace(/\/+$/, "");
  done();
  return ok("Invitación creada. Mándale la liga por un medio privado; dura 48 horas y sirve una vez.", { link: `${base}/invitacion/${r.token}` });
}

export async function changePasswordAction(_: FormState, fd: FormData): Promise<FormState> {
  const { user, tokenHash } = await requireUser();
  if (str(fd, "next", 200) !== str(fd, "next2", 200)) return fail("Las contraseñas nuevas no coinciden.");
  const r = changePassword(getDb(), user, str(fd, "current", 200), str(fd, "next", 200), tokenHash);
  if (!r.ok) return fail(r.error);
  done();
  return ok("Contraseña cambiada. Se cerraron tus otras sesiones.");
}

export async function regenerateCodesAction(_: FormState): Promise<FormState> {
  const { user } = await requireUser();
  const codes = regenerateRecoveryCodes(getDb(), user);
  done();
  return ok("Códigos nuevos generados; los anteriores ya no sirven.", { codes });
}

export async function closeSessionAction(hash: string, _: FormState): Promise<FormState> {
  const { user, tokenHash } = await requireUser();
  if (hash === tokenHash) return fail("Para cerrar esta sesión usa «Cerrar sesión».");
  deleteSessionByHash(getDb(), user.id, hash);
  done();
  return ok("Sesión cerrada.");
}

export async function setUserDisabledAction(targetId: number, disabled: boolean, _: FormState): Promise<FormState> {
  const { user } = await requireUser();
  const r = setUserDisabled(getDb(), user, targetId, disabled);
  if (!r.ok) return fail(r.error);
  done();
  return ok(disabled ? "Usuario desactivado." : "Usuario reactivado.");
}

export async function resetTotpAction(targetId: number, _: FormState): Promise<FormState> {
  const { user } = await requireUser();
  const t = getUser(getDb(), targetId);
  const r = resetUserTotp(getDb(), user, targetId);
  if (!r.ok) return fail(r.error);
  done();
  return ok(`Listo. ${t?.name ?? "El usuario"} dará de alta su 2FA la próxima vez que entre.`);
}
