import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, Bot as BotIcon, CircleAlert, TriangleAlert, Info } from "lucide-react";
import { getDb } from "@/lib/db";
import { overview, monthlySeries, profitByClient } from "@/lib/finance";
import { listOpenAlerts } from "@/lib/alerts";
import { chargeStatus, daysOverdue, listCharges, remaining } from "@/lib/billing";
import { listProspects } from "@/lib/prospects";
import { listBots } from "@/lib/bots";
import { getSettings } from "@/lib/settings";
import { fmtMoney, fmtMoneyShort } from "@/lib/money";
import { addMonthsToPeriod, currentPeriod, daysBetween, fmtAgo, fmtDate, fmtDateShort, fmtPeriod, fmtPeriodShort, nowMs, todayMx } from "@/lib/time";
import { requireUser } from "@/lib/server/session";
import { Badge, Card, EmptyState, PageHeader, Stat } from "@/components/ui";
import { BotStateBadge, ChargeStatusBadge, ClientStatusBadge } from "@/components/status";
import { ColumnChart } from "@/components/ColumnChart";

export const metadata: Metadata = { title: "Resumen" };

const SEV_ICON = { urgente: CircleAlert, aviso: TriangleAlert, info: Info } as const;
const SEV_CLASS = { urgente: "border-danger/40 bg-danger-soft text-danger-ink", aviso: "border-warn/40 bg-warn-soft text-warn-ink", info: "border-line bg-surface text-ink" } as const;

export default async function Dashboard() {
  const { user } = await requireUser();
  const db = getDb();
  const today = todayMx();
  const s = getSettings(db);
  const o = overview(db, today);
  const series = monthlySeries(db, 6);
  const alerts = listOpenAlerts(db).filter((a) => a.severity !== "info").slice(0, 4);
  const upcoming = listCharges(db, { openOnly: true })
    .filter((c) => c.due_date && c.amount_cents > 0 && daysBetween(today, c.due_date) <= 30)
    .sort((a, b) => (a.due_date! < b.due_date! ? -1 : 1))
    .slice(0, 7);
  const prospects = listProspects(db, "cotizado").slice(0, 5);
  const bots = listBots(db);
  const yearFrom = addMonthsToPeriod(currentPeriod(), -11);
  const profits = profitByClient(db, yearFrom, currentPeriod()).sort((a, b) => b.profit - a.profit);
  const hour = new Date(nowMs() - 6 * 3_600_000).getUTCHours();
  const hello = hour < 12 ? "Buenos días" : hour < 19 ? "Buenas tardes" : "Buenas noches";

  return (
    <>
      <PageHeader title={`${hello}, ${user.name.split(" ")[0]}`} subtitle={`Así va Zyntell · ${fmtDate(today)}`} />

      {alerts.length ? (
        <ul className="mb-6 grid grid-cols-1 gap-2 md:grid-cols-2">
          {alerts.map((a) => {
            const Icon = SEV_ICON[a.severity];
            return (
              <li key={a.id}>
                <Link href={a.href ?? "/avisos"} className={`flex items-start gap-3 rounded-xl border px-4 py-3 text-sm transition-shadow hover:shadow-md ${SEV_CLASS[a.severity]}`}>
                  <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
                  <span className="min-w-0"><span className="block font-semibold">{a.title}</span>{a.body ? <span className="block truncate text-xs opacity-80">{a.body}</span> : null}</span>
                  <ArrowUpRight className="ml-auto size-4 shrink-0 opacity-60" aria-hidden />
                </Link>
              </li>
            );
          })}
        </ul>
      ) : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Ingreso fijo al mes" value={fmtMoneyShort(o.mrr)} tone="brand" hint={`${o.activeClients} activos · ${o.implementingClients} en implementación`} href="/clientes" />
        <Stat label={`Cobrado en ${fmtPeriodShort(o.period)}`} value={fmtMoneyShort(o.collected)} tone="ok" href="/cobranza?tab=pagos" />
        <Stat label="Por cobrar" value={fmtMoneyShort(o.overdue + o.upcoming + o.undated)} tone={o.overdue ? "danger" : "gold"}
          hint={o.overdue ? `${fmtMoneyShort(o.overdue)} vencido (${o.clientsOverdue} ${o.clientsOverdue === 1 ? "cliente" : "clientes"})` : o.undated ? `${fmtMoneyShort(o.undated)} sin fecha` : "Nada vencido"} href="/cobranza" />
        <Stat label={`Gastos de ${fmtPeriodShort(o.period)}`} value={fmtMoneyShort(o.expenses)} tone="neutral" href="/gastos" />
        <Stat label="Ganancia del mes" value={<span className={o.profit < 0 ? "text-danger-ink" : ""}>{fmtMoneyShort(o.profit)}</span>} tone={o.profit < 0 ? "danger" : "ok"} hint="Cobrado − gastos" />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-[1.6fr_1fr]">
        <Card title="Ingresos y gastos · últimos 6 meses">
          <ColumnChart
            ariaLabel="Ingresos cobrados y gastos por mes, últimos 6 meses"
            unit="money"
            series={[
              { key: "income", label: "Cobrado", color: "var(--chart-1)" },
              { key: "expenses", label: "Gastos", color: "var(--chart-2)" },
            ]}
            groups={series.map((m) => ({ label: fmtPeriodShort(m.period), longLabel: fmtPeriod(m.period), values: { income: m.income, expenses: m.expenses } }))}
            extraRows={{ label: "Ganancia", values: series.map((m) => m.profit) }}
          />
        </Card>

        <Card title="Próximos cobros" actions={<Link href="/cobranza" className="enlace text-sm">Ver todo</Link>} padded={upcoming.length === 0}>
          {upcoming.length === 0 ? <EmptyState title="Nada en los próximos 30 días" /> : (
            <ul className="divide-y divide-line">
              {upcoming.map((c) => (
                <li key={c.id}>
                  <Link href={`/clientes/${c.client_id}?tab=cobros`} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-surface-2/60">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold">{c.client_name}</div>
                      <div className="truncate text-xs text-ink-soft">{c.concept} · {fmtDateShort(c.due_date)}</div>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <span className="cifras text-sm font-bold">{fmtMoneyShort(remaining(c))}</span>
                      <ChargeStatusBadge status={chargeStatus(c, today, s.dueSoonDays)} daysLate={daysOverdue(c, today)} />
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card title="Prospectos abiertos" actions={<Link href="/prospectos" className="enlace text-sm">Ver todos</Link>} padded={prospects.length === 0}>
          {prospects.length === 0 ? <EmptyState title="Sin prospectos cotizados" /> : (
            <ul className="divide-y divide-line">
              {prospects.map((p) => {
                const d = p.next_step_on ? daysBetween(today, p.next_step_on) : null;
                return (
                  <li key={p.id}>
                    <Link href={`/prospectos/${p.id}`} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-surface-2/60">
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold">{p.business_name}</div>
                        <div className="truncate text-xs text-ink-soft">{p.next_step ?? "Sin siguiente paso"}{p.next_step_on ? ` · ${fmtDateShort(p.next_step_on)}` : ""}</div>
                      </div>
                      {d !== null ? <Badge tone={d < 0 ? "danger" : d <= 1 ? "gold" : "neutral"}>{d < 0 ? `Atrasado ${-d} d` : d === 0 ? "Hoy" : d === 1 ? "Mañana" : `En ${d} días`}</Badge> : null}
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
        <Card title="Bots" actions={<Link href="/bots" className="enlace text-sm">Ver todos</Link>} padded={bots.length === 0}>
          {bots.length === 0 ? (
            <EmptyState title="Ningún bot conectado">Conecta el bot de Pro Pigment Luxxe desde su ficha (pestaña Bots).</EmptyState>
          ) : (
            <ul className="divide-y divide-line">
              {bots.map((b) => (
                <li key={b.id} className="flex items-center justify-between gap-3 px-5 py-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <BotIcon className="size-4 shrink-0 text-ink-faint" aria-hidden />
                    <div className="min-w-0">
                      <Link href={`/clientes/${b.client_id}?tab=bots`} className="block truncate text-sm font-semibold hover:text-brand-ink">{b.client_name}</Link>
                      <div className="text-xs text-ink-soft">Señal {fmtAgo(b.last_seen_at)}</div>
                    </div>
                  </div>
                  <BotStateBadge state={b.online_state} />
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card title="Ganancia por cliente · últimos 12 meses" className="mt-6" padded={profits.length === 0}>
        {profits.length === 0 ? <EmptyState title="Aún no hay movimientos" /> : (
          <div className="overflow-x-auto">
            <table className="tabla">
              <thead><tr><th>Cliente</th><th>Estado</th><th className="num">Cobrado</th><th className="num">Sus gastos</th><th className="num">Ganancia</th><th className="num">Margen</th><th className="num">Le falta pagar</th></tr></thead>
              <tbody>
                {profits.map((r) => (
                  <tr key={r.clientId}>
                    <td><Link href={`/clientes/${r.clientId}`} className="enlace">{r.name}</Link></td>
                    <td><ClientStatusBadge status={r.status as "activo"} /></td>
                    <td className="num">{fmtMoney(r.income)}</td>
                    <td className="num text-ink-soft">{fmtMoney(r.expenses)}</td>
                    <td className={`num font-bold ${r.profit < 0 ? "text-danger-ink" : ""}`}>{fmtMoney(r.profit)}</td>
                    <td className="num text-ink-soft">{r.margin === null ? "—" : `${r.margin.toLocaleString("es-MX")} %`}</td>
                    <td className="num">{r.owed ? fmtMoney(r.owed) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="px-5 py-3 text-xs text-ink-faint">Los gastos generales (servidor, dominio, licencias) no se reparten entre clientes; aparecen en la ganancia del mes. Montos sin IVA.</p>
          </div>
        )}
      </Card>
    </>
  );
}
