import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { getDb } from "@/lib/db";
import { listProspects, PROSPECT_STATUSES, PROSPECT_STATUS_LABEL, type Prospect } from "@/lib/prospects";
import { fmtMoneyShort } from "@/lib/money";
import { daysBetween, fmtDateShort, todayMx } from "@/lib/time";
import { requireUser } from "@/lib/server/session";
import { Badge, PageHeader } from "@/components/ui";

export const metadata: Metadata = { title: "Prospectos" };

function Item({ p, today }: { p: Prospect; today: string }) {
  const d = p.next_step_on ? daysBetween(today, p.next_step_on) : null;
  const monthly = p.quoted_monthly_cents;
  return (
    <Link href={`/prospectos/${p.id}`} className="tarjeta block p-4 transition-colors hover:border-brand-ink/40">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate font-bold">{p.business_name}</div>
          <div className="truncate text-xs text-ink-soft">{[p.business_type, p.plan_name ? `Plan ${p.plan_name}` : null].filter(Boolean).join(" · ") || "Sin datos de plan"}</div>
        </div>
        {monthly ? <span className="cifras shrink-0 text-sm font-bold">{fmtMoneyShort(monthly)}<span className="text-xs font-normal text-ink-soft">/mes</span></span> : null}
      </div>
      {p.status === "cotizado" && p.next_step ? (
        <div className="mt-3 flex items-center justify-between gap-2 border-t border-line pt-2.5 text-xs">
          <span className="truncate text-ink-soft">{p.next_step}</span>
          {d !== null ? <Badge tone={d < 0 ? "danger" : d <= 1 ? "gold" : "neutral"}>{d < 0 ? `Atrasado ${-d} d` : d === 0 ? "Hoy" : d === 1 ? "Mañana" : fmtDateShort(p.next_step_on)}</Badge> : null}
        </div>
      ) : null}
      {p.status === "perdido" && p.lost_reason ? <div className="mt-2 text-xs text-ink-soft">Motivo: {p.lost_reason}</div> : null}
      {p.status === "ganado" && p.closed_on ? <div className="mt-2 text-xs text-ok-ink">Ganado el {fmtDateShort(p.closed_on)}</div> : null}
    </Link>
  );
}

export default async function ProspectsPage() {
  await requireUser();
  const db = getDb();
  const today = todayMx();
  const all = listProspects(db);
  const open = all.filter((p) => p.status === "cotizado");
  const pipeline = open.reduce((t, p) => t + (p.quoted_monthly_cents ?? 0), 0);
  return (
    <>
      <PageHeader
        title="Prospectos"
        subtitle={`${open.length} cotizados${pipeline ? ` · ${fmtMoneyShort(pipeline)}/mes si se ganan todos` : ""}`}
        actions={<Link href="/prospectos/nuevo" className="boton"><Plus className="size-4" aria-hidden />Nuevo prospecto</Link>}
      />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {PROSPECT_STATUSES.map((st) => {
          const items = all.filter((p) => p.status === st);
          return (
            <section key={st} aria-labelledby={`col-${st}`}>
              <h2 id={`col-${st}`} className="mb-3 flex items-center gap-2">
                <span className={`size-2 rounded-full ${st === "cotizado" ? "bg-gold" : st === "ganado" ? "bg-ok" : "bg-ink-faint"}`} aria-hidden />
                <span className="rotulo">{PROSPECT_STATUS_LABEL[st]}</span>
                <span className="text-xs text-ink-faint">{items.length}</span>
              </h2>
              <div className="space-y-3">
                {items.length ? items.map((p) => <Item key={p.id} p={p} today={today} />) : <p className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-ink-faint">Nada aquí</p>}
              </div>
            </section>
          );
        })}
      </div>
    </>
  );
}
