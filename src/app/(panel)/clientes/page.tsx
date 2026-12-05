import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { getDb } from "@/lib/db";
import { listClients } from "@/lib/clients";
import { clientBalance, listCharges } from "@/lib/billing";
import { clientUsage, listBots, type Bot } from "@/lib/bots";
import { fmtMoneyShort } from "@/lib/money";
import { currentPeriod, fmtDateShort, todayMx } from "@/lib/time";
import { requireUser } from "@/lib/server/session";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { BotStateBadge, ClientStatusBadge } from "@/components/status";
import { UsageBar } from "@/components/UsageBar";

export const metadata: Metadata = { title: "Clientes" };

export default async function ClientsPage({ searchParams }: { searchParams: Promise<{ todos?: string }> }) {
  await requireUser();
  const { todos } = await searchParams;
  const db = getDb();
  const today = todayMx();
  const period = currentPeriod();
  const clients = listClients(db, { includeEnded: todos === "1" });
  const rows = clients.map((c) => {
    const bal = clientBalance(listCharges(db, { clientId: c.id }), today);
    const bots = listBots(db, { clientId: c.id });
    const usage = bots.length ? clientUsage(db, c.id, period).conversations : null;
    const botState: Bot["online_state"] | null = bots.some((b) => b.online_state === "sin_senal") ? "sin_senal"
      : bots.some((b) => b.online_state === "en_linea") ? "en_linea" : bots.length ? "desconocido" : null;
    return { c, bal, usage, botState };
  });

  return (
    <>
      <PageHeader
        title="Clientes"
        subtitle={`${clients.length} ${clients.length === 1 ? "cliente" : "clientes"}${todos === "1" ? " (incluye bajas)" : ""}`}
        actions={
          <>
            <Link href={todos === "1" ? "/clientes" : "/clientes?todos=1"} className="boton-borde">{todos === "1" ? "Ocultar bajas" : "Ver bajas"}</Link>
            <Link href="/clientes/nuevo" className="boton"><Plus className="size-4" aria-hidden />Nuevo cliente</Link>
          </>
        }
      />
      {rows.length === 0 ? (
        <Card><EmptyState title="Aún no hay clientes" action={<Link href="/clientes/nuevo" className="boton">Agregar el primero</Link>}>Cuando ganes un prospecto, pasa aquí con sus datos.</EmptyState></Card>
      ) : (
        <>
          {/* Celular: tarjetas */}
          <ul className="space-y-3 md:hidden">
            {rows.map(({ c, bal, usage, botState }) => (
              <li key={c.id}>
                <Link href={`/clientes/${c.id}`} className="tarjeta block p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="truncate font-bold">{c.name}</div>
                      <div className="text-xs text-ink-soft">{c.plan_name ?? "Sin plan"} · {fmtMoneyShort(c.monthly_cents)}/mes</div>
                    </div>
                    <ClientStatusBadge status={c.status} />
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                    {bal.overdueCents > 0 ? <Badge tone="danger">Vencido {fmtMoneyShort(bal.overdueCents)}</Badge> : null}
                    {bal.nextDue ? <Badge tone="neutral">Próximo cobro {fmtDateShort(bal.nextDue.due_date)}</Badge> : null}
                    {botState ? <BotStateBadge state={botState} /> : null}
                  </div>
                  {usage !== null && c.plan_conversations ? <div className="mt-3"><UsageBar used={usage} included={c.plan_conversations} compact /></div> : null}
                </Link>
              </li>
            ))}
          </ul>

          {/* Computadora: tabla */}
          <Card padded={false} className="hidden md:block">
            <table className="tabla">
              <thead>
                <tr>
                  <th>Cliente</th><th>Estado</th><th>Plan</th><th className="num">Mensualidad</th><th className="num">Vencido</th><th>Próximo cobro</th><th>Bot</th><th className="w-44">Uso del mes</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ c, bal, usage, botState }) => (
                  <tr key={c.id}>
                    <td>
                      <Link href={`/clientes/${c.id}`} className="enlace">{c.name}</Link>
                      {c.business_type ? <div className="text-xs text-ink-soft">{c.business_type}</div> : null}
                    </td>
                    <td><ClientStatusBadge status={c.status} /></td>
                    <td className="text-ink-soft">{c.plan_name ?? "—"}</td>
                    <td className="num">{fmtMoneyShort(c.monthly_cents)}</td>
                    <td className={`num ${bal.overdueCents ? "font-bold text-danger-ink" : "text-ink-faint"}`}>
                      {bal.overdueCents ? fmtMoneyShort(bal.overdueCents) : "—"}
                      {bal.maxDaysOverdue ? <div className="text-xs font-normal">{bal.maxDaysOverdue} días</div> : null}
                    </td>
                    <td className="whitespace-nowrap">{bal.nextDue ? <>{fmtDateShort(bal.nextDue.due_date)} <span className="text-xs text-ink-soft">· {fmtMoneyShort(bal.nextDue.amount_cents - bal.nextDue.paid_cents)}</span></> : <span className="text-ink-faint">—</span>}</td>
                    <td>{botState ? <BotStateBadge state={botState} /> : <span className="text-xs text-ink-faint">Sin bot</span>}</td>
                    <td>{usage !== null && c.plan_conversations ? <UsageBar used={usage} included={c.plan_conversations} compact /> : <span className="text-xs text-ink-faint">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </>
      )}
    </>
  );
}
