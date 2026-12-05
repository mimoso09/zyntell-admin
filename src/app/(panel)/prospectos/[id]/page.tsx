import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Trophy, X } from "lucide-react";
import { getDb } from "@/lib/db";
import { getProspect } from "@/lib/prospects";
import { listPlans } from "@/lib/plans";
import { centsToInput, fmtMoneyShort } from "@/lib/money";
import { fmtDate, todayMx } from "@/lib/time";
import { requireUser } from "@/lib/server/session";
import { ActionForm, Modal, SubmitButton } from "@/components/forms";
import { Card, Field, PageHeader } from "@/components/ui";
import { ProspectStatusBadge } from "@/components/status";
import { ProspectFields } from "@/components/ProspectFields";
import { lostProspectAction, reopenProspectAction, updateProspectAction, winProspectAction } from "../../actions";

export const metadata: Metadata = { title: "Prospecto" };

export default async function ProspectPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const id = Number((await params).id);
  const db = getDb();
  const p = Number.isSafeInteger(id) ? getProspect(db, id) : undefined;
  if (!p) notFound();
  const plans = listPlans(db);
  const plan = plans.find((x) => x.id === p.plan_id) ?? plans.find((x) => x.code === "profesional");
  const monthly = p.quoted_monthly_cents ?? plan?.monthly_cents ?? 0;
  const impl = p.quoted_implementation_cents ?? plan?.implementation_cents ?? 0;

  return (
    <>
      <PageHeader
        back={{ href: "/prospectos", label: "Prospectos" }}
        title={p.business_name}
        subtitle={<span className="flex flex-wrap items-center gap-2"><ProspectStatusBadge status={p.status} />{p.plan_name ? <span>Plan {p.plan_name}</span> : null}{p.quoted_monthly_cents ? <span>· {fmtMoneyShort(p.quoted_monthly_cents)}/mes</span> : null}</span>}
        actions={
          p.status === "cotizado" ? (
            <>
              <Modal trigger={<><Trophy className="size-4" aria-hidden />Ganado</>} triggerClassName="boton boton-oro" title="¡Ganado! Pasar a cliente" description="Se crea el cliente con sus datos, en implementación, con sus cobros de implementación.">
                <ActionForm action={winProspectAction.bind(null, p.id)} className="space-y-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Field label="Plan contratado" htmlFor="w_plan">
                      <select id="w_plan" name="plan_id" required defaultValue={plan?.id} className="campo">
                        {plans.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                      </select>
                    </Field>
                    <Field label="Mensualidad" htmlFor="w_monthly"><input id="w_monthly" name="monthly" inputMode="decimal" required defaultValue={centsToInput(monthly)} className="campo cifras" /></Field>
                    <Field label="Implementación (total)" htmlFor="w_impl"><input id="w_impl" name="implementation" inputMode="decimal" defaultValue={centsToInput(impl)} className="campo cifras" /></Field>
                    <Field label="¿Cómo la cobras?" htmlFor="w_split">
                      <select id="w_split" name="split" defaultValue="mitad" className="campo">
                        <option value="mitad">50 % anticipo + 50 % al entregar</option>
                        <option value="uno">Un solo pago</option>
                        <option value="ninguno">No crear cobro</option>
                      </select>
                    </Field>
                    <Field label="Vence el anticipo / pago" htmlFor="w_due"><input id="w_due" name="first_due" type="date" defaultValue={todayMx()} className="campo" /></Field>
                    <Field label="Plazo mínimo (meses)" htmlFor="w_term"><input id="w_term" name="term_months" type="number" min={0} max={120} className="campo cifras" /></Field>
                    <Field label="Día de cobro" htmlFor="w_day"><input id="w_day" name="billing_day" type="number" min={1} max={28} defaultValue={5} className="campo cifras" /></Field>
                    <Field label="Días de tolerancia" htmlFor="w_grace"><input id="w_grace" name="grace_days" type="number" min={0} max={60} defaultValue={10} className="campo cifras" /></Field>
                  </div>
                  <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" name="free_first_month" className="size-4 accent-[var(--brand)]" /> Primer mes gratis</label>
                  <div className="flex justify-end"><SubmitButton pendingText="Creando cliente…">Crear cliente</SubmitButton></div>
                </ActionForm>
              </Modal>
              <Modal trigger={<><X className="size-4" aria-hidden />Perdido</>} triggerClassName="boton-borde" title="Marcar como perdido">
                <ActionForm action={lostProspectAction.bind(null, p.id)} closeOnOk className="space-y-4">
                  <Field label="¿Por qué se perdió?" htmlFor="l_reason" help="Sirve para ajustar precios y propuesta."><input id="l_reason" name="reason" required minLength={3} maxLength={300} className="campo" placeholder="Precio, eligió otro proveedor, no era el momento…" /></Field>
                  <div className="flex justify-end"><SubmitButton className="boton-borde boton-peligro">Marcar perdido</SubmitButton></div>
                </ActionForm>
              </Modal>
            </>
          ) : p.status === "perdido" ? (
            <ActionForm action={reopenProspectAction.bind(null, p.id)}><SubmitButton className="boton-borde">Reabrir</SubmitButton></ActionForm>
          ) : p.client_id ? (
            <Link href={`/clientes/${p.client_id}`} className="boton">Ver cliente</Link>
          ) : null
        }
      />
      {p.status === "perdido" ? (
        <p className="tarjeta mb-6 px-4 py-3 text-sm text-ink-soft">Perdido el {fmtDate(p.closed_on)}. Motivo: <span className="text-ink">{p.lost_reason}</span></p>
      ) : null}
      <Card className="max-w-3xl" title={p.status === "ganado" ? "Datos (ya es cliente; se editan en su ficha)" : "Datos y seguimiento"}>
        {p.status === "ganado" ? (
          <fieldset disabled className="opacity-80"><ProspectFields plans={plans} p={p} /></fieldset>
        ) : (
          <ActionForm action={updateProspectAction.bind(null, p.id)}>
            <ProspectFields plans={plans} p={p} />
            <div className="mt-6 flex justify-end border-t border-line pt-5"><SubmitButton>Guardar cambios</SubmitButton></div>
          </ActionForm>
        )}
      </Card>
    </>
  );
}
