import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/lib/db";
import { chargeStatus, daysOverdue, listCharges, listPayments, METHOD_LABEL, remaining } from "@/lib/billing";
import { getSettings } from "@/lib/settings";
import { fmtMoney, fmtMoneyShort } from "@/lib/money";
import { addMonthsToPeriod, currentPeriod, fmtDateShort, fmtPeriod, isPeriod, todayMx } from "@/lib/time";
import { requireUser } from "@/lib/server/session";
import { Card, EmptyState, PageHeader, Stat, Tabs } from "@/components/ui";
import { ChargeStatusBadge } from "@/components/status";
import { PaymentModal } from "@/components/PaymentModal";

export const metadata: Metadata = { title: "Cobranza" };

export default async function CollectionsPage({ searchParams }: { searchParams: Promise<{ tab?: string; mes?: string }> }) {
  await requireUser();
  const sp = await searchParams;
  const tab = sp.tab === "pagos" ? "pagos" : "pendiente";
  const db = getDb();
  const today = todayMx();
  const s = getSettings(db);
  const open = listCharges(db, { openOnly: true }).filter((c) => c.amount_cents > 0);
  const withStatus = open.map((c) => ({ c, st: chargeStatus(c, today, s.dueSoonDays) }));
  const order = { vencido: 0, por_vencer: 1, pendiente: 2, pagado: 3, sin_costo: 3, cancelado: 3 } as const;
  withStatus.sort((a, b) => order[a.st] - order[b.st] || (a.c.due_date ?? "9999") .localeCompare(b.c.due_date ?? "9999"));
  const sum = (f: (x: (typeof withStatus)[number]) => boolean) => withStatus.filter(f).reduce((t, x) => t + remaining(x.c), 0);
  const overdue = sum((x) => x.st === "vencido");
  const soon = sum((x) => x.st === "por_vencer");
  const later = sum((x) => x.st === "pendiente" && !!x.c.due_date);
  const undated = sum((x) => !x.c.due_date);

  const month = sp.mes && isPeriod(sp.mes) ? sp.mes : currentPeriod();
  const payments = tab === "pagos" ? listPayments(db, { period: month }) : [];
  const monthTotal = payments.reduce((t, p) => t + p.amount_cents, 0);

  return (
    <>
      <PageHeader title="Cobranza" subtitle="Lo que deben los clientes y lo que ya pagaron. Montos sin IVA." />
      <Tabs current={tab} tabs={[{ key: "pendiente", label: "Por cobrar", href: "/cobranza" }, { key: "pagos", label: "Pagos recibidos", href: "/cobranza?tab=pagos" }]} />

      {tab === "pendiente" ? (
        <>
          <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Vencido" value={fmtMoneyShort(overdue)} tone={overdue ? "danger" : "neutral"} />
            <Stat label={`Vence en ${s.dueSoonDays} días o menos`} value={fmtMoneyShort(soon)} tone="warn" />
            <Stat label="Más adelante" value={fmtMoneyShort(later)} tone="brand" />
            <Stat label="Sin fecha" value={fmtMoneyShort(undated)} tone="gold" hint="Ej. liquidación al entregar" />
          </div>
          <Card padded={withStatus.length === 0}>
            {withStatus.length === 0 ? <EmptyState title="Todo al corriente">No hay nada pendiente de cobro.</EmptyState> : (
              <div className="overflow-x-auto">
                <table className="tabla">
                  <thead><tr><th>Cliente</th><th>Concepto</th><th>Vence</th><th className="num">Falta</th><th>Estado</th><th /></tr></thead>
                  <tbody>
                    {withStatus.map(({ c, st }) => (
                      <tr key={c.id}>
                        <td><Link href={`/clientes/${c.client_id}?tab=cobros`} className="enlace">{c.client_name}</Link></td>
                        <td className="min-w-48">{c.concept}{c.paid_cents ? <div className="text-xs text-ink-soft">Pagado {fmtMoney(c.paid_cents)} de {fmtMoney(c.amount_cents)}</div> : null}</td>
                        <td className="whitespace-nowrap">{c.due_date ? fmtDateShort(c.due_date) : <span className="text-ink-soft">{c.due_note ?? "Sin fecha"}</span>}</td>
                        <td className="num font-bold">{fmtMoney(remaining(c))}</td>
                        <td><ChargeStatusBadge status={st} daysLate={daysOverdue(c, today)} /></td>
                        <td className="text-right"><PaymentModal charge={c} withClient /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <Link href={`/cobranza?tab=pagos&mes=${addMonthsToPeriod(month, -1)}`} className="boton-borde boton-chico" aria-label="Mes anterior">←</Link>
            <span className="tecnica min-w-40 text-center font-bold capitalize">{fmtPeriod(month)}</span>
            <Link href={`/cobranza?tab=pagos&mes=${addMonthsToPeriod(month, 1)}`} className="boton-borde boton-chico" aria-label="Mes siguiente">→</Link>
            <span className="ml-auto text-sm text-ink-soft">Total: <strong className="cifras text-ink">{fmtMoney(monthTotal)}</strong></span>
          </div>
          <Card padded={payments.length === 0}>
            {payments.length === 0 ? <EmptyState title="Sin pagos en este mes" /> : (
              <div className="overflow-x-auto">
                <table className="tabla">
                  <thead><tr><th>Fecha</th><th>Cliente</th><th>Concepto</th><th>Forma</th><th className="num">Monto</th></tr></thead>
                  <tbody>
                    {payments.map((p) => (
                      <tr key={p.id}>
                        <td className="whitespace-nowrap">{fmtDateShort(p.paid_on)}</td>
                        <td><Link href={`/clientes/${p.client_id}?tab=cobros`} className="enlace">{p.client_name}</Link></td>
                        <td>{p.charge_concept ?? "—"}{p.reference ? <div className="text-xs text-ink-soft">{p.reference}</div> : null}</td>
                        <td>{METHOD_LABEL[p.method] ?? p.method}</td>
                        <td className="num font-semibold">{fmtMoney(p.amount_cents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </>
  );
}
