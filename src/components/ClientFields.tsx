import type { Client } from "@/lib/clients";
import type { Plan } from "@/lib/plans";
import { centsToInput, fmtMoneyShort } from "@/lib/money";
import { Field } from "./ui";

/** Campos del alta/edición de cliente. */
export function ClientFields({ plans, c }: { plans: Plan[]; c?: Partial<Client> }) {
  return (
    <div className="space-y-6">
      <fieldset className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <legend className="rotulo mb-3">Negocio</legend>
        <Field label="Nombre del negocio" htmlFor="name" className="sm:col-span-2">
          <input id="name" name="name" required maxLength={120} defaultValue={c?.name ?? ""} className="campo" />
        </Field>
        <Field label="Giro" htmlFor="business_type">
          <input id="business_type" name="business_type" maxLength={80} defaultValue={c?.business_type ?? ""} placeholder="Clínica, consultorio, salón…" className="campo" />
        </Field>
        <Field label="Dominio del bot" htmlFor="bot_domain" help="Opcional. Ej. bot.clinica.com">
          <input id="bot_domain" name="bot_domain" maxLength={160} defaultValue={c?.bot_domain ?? ""} className="campo mono text-sm" />
        </Field>
      </fieldset>

      <fieldset className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <legend className="rotulo mb-3">Contacto</legend>
        <Field label="Nombre" htmlFor="contact_name">
          <input id="contact_name" name="contact_name" maxLength={120} defaultValue={c?.contact_name ?? ""} className="campo" />
        </Field>
        <Field label="WhatsApp / teléfono" htmlFor="contact_phone">
          <input id="contact_phone" name="contact_phone" type="tel" maxLength={40} defaultValue={c?.contact_phone ?? ""} className="campo" />
        </Field>
        <Field label="Correo" htmlFor="contact_email">
          <input id="contact_email" name="contact_email" type="email" maxLength={160} defaultValue={c?.contact_email ?? ""} className="campo" />
        </Field>
      </fieldset>

      <fieldset className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <legend className="rotulo mb-3">Plan y cobro</legend>
        <Field label="Plan" htmlFor="plan_id">
          <select id="plan_id" name="plan_id" defaultValue={c?.plan_id ?? ""} className="campo">
            <option value="">Sin plan</option>
            {plans.map((p) => (
              <option key={p.id} value={p.id}>{p.name} · {fmtMoneyShort(p.monthly_cents)}/mes · {p.conversations.toLocaleString("es-MX")} conv.</option>
            ))}
          </select>
        </Field>
        <Field label="Mensualidad (MXN, sin IVA)" htmlFor="monthly" help="La que se le cobra a este cliente.">
          <input id="monthly" name="monthly" inputMode="decimal" required defaultValue={centsToInput(c?.monthly_cents ?? plans.find((p) => p.code === "profesional")?.monthly_cents)} className="campo cifras" />
        </Field>
        <Field label="Inicio del servicio" htmlFor="service_start" help="Desde aquí se generan las mensualidades.">
          <input id="service_start" name="service_start" type="date" defaultValue={c?.service_start ?? ""} className="campo" />
        </Field>
        <Field label="Día de cobro" htmlFor="billing_day" help="Del 1 al 28.">
          <input id="billing_day" name="billing_day" type="number" min={1} max={28} required defaultValue={c?.billing_day ?? 5} className="campo cifras" />
        </Field>
        <Field label="Días de tolerancia" htmlFor="grace_days" help="Después, se puede suspender.">
          <input id="grace_days" name="grace_days" type="number" min={0} max={60} required defaultValue={c?.grace_days ?? 10} className="campo cifras" />
        </Field>
        <Field label="Plazo mínimo (meses)" htmlFor="term_months" help="Opcional.">
          <input id="term_months" name="term_months" type="number" min={0} max={120} defaultValue={c?.term_months ?? ""} className="campo cifras" />
        </Field>
        <label className="flex items-center gap-2.5 text-sm font-semibold sm:col-span-3">
          <input type="checkbox" name="free_first_month" defaultChecked={!!c?.free_first_month} className="size-4 accent-[var(--brand)]" />
          Primer mes gratis (la primera mensualidad sale en $0)
        </label>
      </fieldset>

      <Field label="Notas" htmlFor="notes">
        <textarea id="notes" name="notes" maxLength={4000} defaultValue={c?.notes ?? ""} className="campo" placeholder="Acuerdos, promociones, detalles del contrato…" />
      </Field>
    </div>
  );
}
