import type { Plan } from "@/lib/plans";
import type { Prospect } from "@/lib/prospects";
import { centsToInput, fmtMoneyShort } from "@/lib/money";
import { Field } from "./ui";

export function ProspectFields({ plans, p }: { plans: Plan[]; p?: Partial<Prospect> }) {
  return (
    <div className="space-y-6">
      <fieldset className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <legend className="rotulo mb-3">Negocio y contacto</legend>
        <Field label="Negocio" htmlFor="business_name"><input id="business_name" name="business_name" required maxLength={120} defaultValue={p?.business_name ?? ""} className="campo" /></Field>
        <Field label="Giro" htmlFor="business_type"><input id="business_type" name="business_type" maxLength={80} defaultValue={p?.business_type ?? ""} className="campo" /></Field>
        <Field label="Contacto" htmlFor="contact_name"><input id="contact_name" name="contact_name" maxLength={120} defaultValue={p?.contact_name ?? ""} className="campo" /></Field>
        <Field label="WhatsApp / teléfono" htmlFor="contact_phone"><input id="contact_phone" name="contact_phone" type="tel" maxLength={40} defaultValue={p?.contact_phone ?? ""} className="campo" /></Field>
        <Field label="Correo" htmlFor="contact_email" className="sm:col-span-2"><input id="contact_email" name="contact_email" type="email" maxLength={160} defaultValue={p?.contact_email ?? ""} className="campo" /></Field>
      </fieldset>
      <fieldset className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <legend className="rotulo mb-3">Cotización</legend>
        <Field label="Plan" htmlFor="plan_id">
          <select id="plan_id" name="plan_id" defaultValue={p?.plan_id ?? ""} className="campo">
            <option value="">Por definir</option>
            {plans.map((pl) => <option key={pl.id} value={pl.id}>{pl.name} · {fmtMoneyShort(pl.monthly_cents)}/mes</option>)}
          </select>
        </Field>
        <Field label="Fecha de la cotización" htmlFor="quoted_on"><input id="quoted_on" name="quoted_on" type="date" defaultValue={p?.quoted_on ?? ""} className="campo" /></Field>
        <Field label="Mensualidad cotizada" htmlFor="quoted_monthly" help="Vacío = precio de lista del plan."><input id="quoted_monthly" name="quoted_monthly" inputMode="decimal" defaultValue={centsToInput(p?.quoted_monthly_cents)} className="campo cifras" /></Field>
        <Field label="Implementación cotizada" htmlFor="quoted_implementation"><input id="quoted_implementation" name="quoted_implementation" inputMode="decimal" defaultValue={centsToInput(p?.quoted_implementation_cents)} className="campo cifras" /></Field>
      </fieldset>
      <fieldset className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_12rem]">
        <legend className="rotulo mb-3">Siguiente paso</legend>
        <Field label="¿Qué sigue?" htmlFor="next_step"><input id="next_step" name="next_step" maxLength={200} defaultValue={p?.next_step ?? ""} className="campo" placeholder="Demo, llamada, mandar contrato…" /></Field>
        <Field label="¿Cuándo?" htmlFor="next_step_on" help="Te avisamos un día antes."><input id="next_step_on" name="next_step_on" type="date" defaultValue={p?.next_step_on ?? ""} className="campo" /></Field>
      </fieldset>
      <Field label="Notas" htmlFor="notes"><textarea id="notes" name="notes" maxLength={4000} defaultValue={p?.notes ?? ""} className="campo" /></Field>
    </div>
  );
}
