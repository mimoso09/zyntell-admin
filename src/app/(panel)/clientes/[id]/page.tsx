import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FileDown, MessageCircle, Pencil, PartyPopper, RefreshCw } from "lucide-react";
import { getDb } from "@/lib/db";
import { CLIENT_STATUS_LABEL, CLIENT_STATUSES, getClient } from "@/lib/clients";
import { clientBalance, listCharges } from "@/lib/billing";
import { collectionMessage, whatsappLink } from "@/lib/collection-message";
import { getSettings } from "@/lib/settings";
import { listAudit } from "@/lib/audit";
import { monthlySeries } from "@/lib/finance";
import { fmtMoney, fmtMoneyShort } from "@/lib/money";
import { addMonthsToPeriod, currentPeriod, fmtDate, fmtDateShort, fmtInstant, fmtPeriod, todayMx } from "@/lib/time";
import { requireUser } from "@/lib/server/session";
import { ActionForm, CopyButton, Modal, SubmitButton } from "@/components/forms";
import { Card, EmptyState, Field, KeyValue, PageHeader, Stat, Tabs } from "@/components/ui";
import { ClientStatusBadge } from "@/components/status";
import { setClientStatusAction } from "../../actions";
import { Cobros } from "./Cobros";
import { Uso } from "./Uso";
import { Bots } from "./Bots";
import { Documentos } from "./Documentos";

const TABS = ["resumen", "cobros", "uso", "bots", "documentos", "bitacora"] as const;
type Tab = (typeof TABS)[number];

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const c = getClient(getDb(), Number((await params).id));
  return { title: c?.name ?? "Cliente" };
}

export default async function ClientPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string; ganado?: string }> }) {
  await requireUser();
  const id = Number((await params).id);
  const sp = await searchParams;
  const tab: Tab = (TABS as readonly string[]).includes(sp.tab ?? "") ? (sp.tab as Tab) : "resumen";
  const db = getDb();
  const c = Number.isSafeInteger(id) ? getClient(db, id) : undefined;
  if (!c) notFound();
  const today = todayMx();
  const settings = getSettings(db);
  const charges = listCharges(db, { clientId: c.id });
  const bal = clientBalance(charges, today);
  const msg = collectionMessage({ clientName: c.name, contactName: c.contact_name, charges, today, settings });
  const wa = msg ? whatsappLink(c.contact_phone, msg) : null;
  const reportPeriod = addMonthsToPeriod(currentPeriod(), -1);

  return (
    <>
      <PageHeader
        back={{ href: "/clientes", label: "Clientes" }}
        title={c.name}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <ClientStatusBadge status={c.status} />
            <span>{c.plan_name ? `Plan ${c.plan_name}` : "Sin plan"} · {fmtMoneyShort(c.monthly_cents)}/mes{c.business_type ? ` · ${c.business_type}` : ""}</span>
          </span>
        }
        actions={
          <>
            <Modal trigger={<><MessageCircle className="size-4" aria-hidden />Mensaje de cobro</>} triggerClassName="boton boton-oro" title="Mensaje de cobro" description="Listo para mandar por WhatsApp. Revísalo antes de enviarlo.">
              {msg ? (
                <div>
                  <pre className="max-h-80 overflow-y-auto whitespace-pre-wrap rounded-lg border border-line bg-surface-2 p-3 font-sans text-sm">{msg}</pre>
                  {!settings.paymentInstructions ? <p className="mt-2 text-xs text-warn-ink">Tip: agrega tus datos de pago (CLABE) en Ajustes y aparecerán aquí.</p> : null}
                  <div className="mt-3 flex flex-wrap justify-end gap-2">
                    <CopyButton text={msg} label="Copiar mensaje" className="boton-borde" />
                    {wa ? <a href={wa} target="_blank" rel="noopener noreferrer" className="boton">Abrir en WhatsApp</a> : null}
                  </div>
                  {!wa ? <p className="mt-2 text-right text-xs text-ink-soft">Agrega el teléfono del contacto para abrirlo directo en WhatsApp.</p> : null}
                </div>
              ) : (
                <EmptyState title="Nada por cobrar">No hay cobros vencidos ni que venzan en los próximos 10 días.</EmptyState>
              )}
            </Modal>
            <Modal trigger={<><RefreshCw className="size-4" aria-hidden />Estado</>} triggerClassName="boton-borde" title="Cambiar estado" description={`Ahora: ${CLIENT_STATUS_LABEL[c.status]}`}>
              <ActionForm action={setClientStatusAction.bind(null, c.id)} closeOnOk className="space-y-4">
                <Field label="Nuevo estado" htmlFor="status">
                  <select id="status" name="status" className="campo" defaultValue={c.status === "implementacion" ? "activo" : c.status}>
                    {CLIENT_STATUSES.filter((s) => s !== c.status).map((s) => <option key={s} value={s}>{CLIENT_STATUS_LABEL[s]}</option>)}
                  </select>
                </Field>
                {!c.service_start ? (
                  <Field label="Inicio del servicio (si lo activas)" htmlFor="service_start" help="Desde esta fecha se generan las mensualidades.">
                    <input id="service_start" name="service_start" type="date" defaultValue={today} className="campo" />
                  </Field>
                ) : null}
                <Field label="Fecha de baja (si lo das de baja)" htmlFor="ended_on">
                  <input id="ended_on" name="ended_on" type="date" defaultValue={today} className="campo" />
                </Field>
                <Field label="Motivo (opcional)" htmlFor="reason">
                  <input id="reason" name="reason" maxLength={300} className="campo" />
                </Field>
                <div className="flex justify-end"><SubmitButton>Cambiar estado</SubmitButton></div>
              </ActionForm>
            </Modal>
            <Link href={`/clientes/${c.id}/editar`} className="boton-borde"><Pencil className="size-4" aria-hidden />Editar</Link>
          </>
        }
      />

      {sp.ganado ? (
        <div className="tarjeta mb-6 flex items-center gap-3 border-ok/40 bg-ok-soft px-4 py-3 text-sm text-ok-ink">
          <PartyPopper className="size-5 shrink-0" aria-hidden />
          <span><strong>¡Prospecto ganado!</strong> Ya es cliente. Revisa sus cobros de implementación y, cuando entregues el bot, cámbialo a «Activo».</span>
        </div>
      ) : null}

      <Tabs
        current={tab}
        tabs={[
          { key: "resumen", label: "Resumen", href: `/clientes/${c.id}` },
          { key: "cobros", label: <>Cobros{bal.overdueCents ? <span className="size-1.5 rounded-full bg-danger" aria-label="con vencidos" /> : null}</>, href: `/clientes/${c.id}?tab=cobros` },
          { key: "uso", label: "Uso", href: `/clientes/${c.id}?tab=uso` },
          { key: "bots", label: "Bots", href: `/clientes/${c.id}?tab=bots` },
          { key: "documentos", label: "Documentos", href: `/clientes/${c.id}?tab=documentos` },
          { key: "bitacora", label: "Bitácora", href: `/clientes/${c.id}?tab=bitacora` },
        ]}
      />

      {tab === "resumen" ? <Resumen c={c} bal={bal} reportPeriod={reportPeriod} /> : null}
      {tab === "cobros" ? <Cobros db={db} client={c} /> : null}
      {tab === "uso" ? <Uso db={db} client={c} /> : null}
      {tab === "bots" ? <Bots db={db} client={c} /> : null}
      {tab === "documentos" ? <Documentos db={db} client={c} /> : null}
      {tab === "bitacora" ? <ClientLog clientId={c.id} /> : null}
    </>
  );

  function Resumen({ c, bal, reportPeriod }: { c: NonNullable<ReturnType<typeof getClient>>; bal: ReturnType<typeof clientBalance>; reportPeriod: string }) {
    const year = monthlySeries(db, 12, { clientId: c.id });
    const income = year.reduce((s, m) => s + m.income, 0);
    const expenses = year.reduce((s, m) => s + m.expenses, 0);
    const owed = bal.overdueCents + bal.upcomingCents + bal.undatedCents;
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Vencido" value={fmtMoneyShort(bal.overdueCents)} tone={bal.overdueCents ? "danger" : "neutral"} hint={bal.maxDaysOverdue ? `${bal.maxDaysOverdue} días de atraso` : "Al corriente"} href={`/clientes/${c.id}?tab=cobros`} />
          <Stat label="Por cobrar" value={fmtMoneyShort(owed)} tone="brand" hint={bal.nextDue ? `Próximo: ${fmtDateShort(bal.nextDue.due_date)}` : bal.undatedCents ? `${fmtMoneyShort(bal.undatedCents)} sin fecha` : "Nada pendiente"} />
          <Stat label="Cobrado (12 meses)" value={fmtMoneyShort(income)} tone="ok" />
          <Stat label="Ganancia (12 meses)" value={fmtMoneyShort(income - expenses)} tone="gold" hint={`Gastos del cliente: ${fmtMoneyShort(expenses)}`} />
        </div>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1.4fr_1fr]">
          <Card title="Datos">
            <KeyValue
              items={[
                { k: "Contacto", v: c.contact_name },
                { k: "WhatsApp / teléfono", v: c.contact_phone },
                { k: "Correo", v: c.contact_email },
                { k: "Dominio del bot", v: c.bot_domain ? <span className="mono text-xs">{c.bot_domain}</span> : null },
                { k: "Inicio del servicio", v: c.service_start ? fmtDate(c.service_start) : "Aún no (en implementación)" },
                { k: "Plazo mínimo", v: c.term_months ? `${c.term_months} meses` : null },
                { k: "Día de cobro", v: `${c.billing_day} de cada mes · ${c.grace_days} días de tolerancia` },
                { k: "Promoción", v: c.free_first_month ? "Primer mes gratis" : null },
              ]}
            />
            {c.notes ? <p className="mt-5 whitespace-pre-line rounded-lg bg-surface-2 p-3 text-sm text-ink-soft">{c.notes}</p> : null}
          </Card>
          <Card title="Reporte mensual">
            <p className="text-sm text-ink-soft">PDF con conversaciones, citas y uso del plan para mandarle al cliente.</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <a href={`/reportes/${c.id}/${reportPeriod}`} target="_blank" rel="noopener" className="boton-borde"><FileDown className="size-4" aria-hidden />{fmtPeriod(reportPeriod)}</a>
              <a href={`/reportes/${c.id}/${currentPeriod()}`} target="_blank" rel="noopener" className="boton-borde">Mes en curso</a>
            </div>
            <p className="mt-3 text-xs text-ink-faint">{fmtMoney(c.monthly_cents)} al mes{c.plan_conversations ? ` · ${c.plan_conversations.toLocaleString("es-MX")} conversaciones incluidas` : ""}.</p>
          </Card>
        </div>
      </div>
    );
  }

  function ClientLog({ clientId }: { clientId: number }) {
    const rows = listAudit(db, { clientId, limit: 100 });
    return (
      <Card title="Bitácora del cliente" padded={rows.length === 0}>
        {rows.length === 0 ? <EmptyState title="Sin movimientos" /> : (
          <ol className="divide-y divide-line">
            {rows.map((r) => (
              <li key={r.id} className="px-5 py-3 text-sm">
                <div>{r.summary}</div>
                <div className="mt-0.5 text-xs text-ink-faint">{fmtInstant(r.at)} · {r.actor}</div>
              </li>
            ))}
          </ol>
        )}
      </Card>
    );
  }
}
