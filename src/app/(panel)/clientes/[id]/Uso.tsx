import type { DB } from "@/lib/db";
import { clientUsage, listBots, USAGE_FIELDS, USAGE_LABEL } from "@/lib/bots";
import { computeOverage, overageFor } from "@/lib/billing";
import { getPlan } from "@/lib/plans";
import type { ClientWithPlan } from "@/lib/clients";
import { fmtMoney } from "@/lib/money";
import { addMonthsToPeriod, currentPeriod, daysInPeriod, fmtAgo, fmtPeriod, fmtPeriodShort, periodsBetween, todayMx } from "@/lib/time";
import { Card, EmptyState } from "@/components/ui";
import { UsageBar } from "@/components/UsageBar";
import { ColumnChart } from "@/components/ColumnChart";
import Link from "next/link";

export function Uso({ db, client }: { db: DB; client: ClientWithPlan }) {
  const bots = listBots(db, { clientId: client.id });
  if (bots.length === 0) {
    return (
      <Card>
        <EmptyState title="Este cliente aún no reporta conteos" action={<Link href={`/clientes/${client.id}?tab=bots`} className="boton">Conectar su bot</Link>}>
          Conecta su bot para ver conversaciones, citas y el uso del plan. El bot solo manda números, nunca datos de pacientes.
        </EmptyState>
      </Card>
    );
  }
  const period = currentPeriod();
  const u = clientUsage(db, client.id, period);
  const included = client.plan_conversations ?? 0;
  const ov = overageFor(db, client.id, period);
  // Proyección simple al cierre del mes (ritmo diario actual).
  const day = Number(todayMx().slice(8, 10));
  const projected = day > 0 ? Math.round((u.conversations / day) * daysInPeriod(period)) : 0;
  const plan = client.plan_id ? getPlan(db, client.plan_id) : undefined;
  const projectedOv = plan ? computeOverage(projected, plan, period) : null;
  const periods = periodsBetween(addMonthsToPeriod(period, -5), period);
  const history = periods.map((p) => ({ p, u: clientUsage(db, client.id, p) }));
  const fmtCount = (f: (typeof USAGE_FIELDS)[number], v: number) => f === "ai_cost_usd_micros" ? `${(v / 1_000_000).toLocaleString("es-MX", { style: "currency", currency: "USD" })}` : v.toLocaleString("es-MX");

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1.1fr_1fr]">
        <Card title={`Conversaciones de ${fmtPeriod(period)}`}>
          {included > 0 ? <UsageBar used={u.conversations} included={included} /> : <p className="text-sm text-ink-soft">Sin plan asignado.</p>}
          <dl className="mt-5 grid grid-cols-3 gap-4 text-sm">
            <div><dt className="rotulo">Excedente a hoy</dt><dd className={`tecnica cifras mt-1 text-lg font-bold ${ov && ov.amountCents ? "text-warn-ink" : ""}`}>{ov ? fmtMoney(ov.amountCents) : "—"}</dd></div>
            <div><dt className="rotulo">Al cierre, a este ritmo</dt><dd className="tecnica cifras mt-1 text-lg font-bold">{projected.toLocaleString("es-MX")}</dd></div>
            <div><dt className="rotulo">Excedente al cierre</dt><dd className={`tecnica cifras mt-1 text-lg font-bold ${projectedOv && projectedOv.amountCents ? "text-warn-ink" : ""}`}>{projectedOv ? fmtMoney(projectedOv.amountCents) : "—"}</dd></div>
          </dl>
          <p className="mt-4 text-xs text-ink-soft">
            Conversación = mismo paciente dentro de 24 h (contrato). Última actualización: {fmtAgo(u.updated_at)}. El excedente se cobra el mes siguiente.
          </p>
        </Card>
        <Card title="Conteos del mes" padded={false}>
          <table className="tabla">
            <tbody>
              {USAGE_FIELDS.map((f) => (
                <tr key={f}><td className="text-ink-soft">{USAGE_LABEL[f]}</td><td className="num font-semibold">{fmtCount(f, u[f])}</td></tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
      <Card title="Últimos 6 meses">
        <ColumnChart
          ariaLabel="Conversaciones por mes de los últimos 6 meses"
          unit="count"
          series={[{ key: "conv", label: "Conversaciones", color: "var(--chart-1)" }]}
          groups={history.map(({ p, u }) => ({ label: fmtPeriodShort(p), longLabel: fmtPeriod(p), values: { conv: u.conversations } }))}
          reference={included ? { value: included, label: "Incluidas en el plan" } : undefined}
        />
      </Card>
    </div>
  );
}
