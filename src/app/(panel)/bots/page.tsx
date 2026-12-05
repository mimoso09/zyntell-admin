import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/lib/db";
import { clientUsage, listBots } from "@/lib/bots";
import { getClient } from "@/lib/clients";
import { getSettings } from "@/lib/settings";
import { currentPeriod, fmtAgo, fmtInstant } from "@/lib/time";
import { requireUser } from "@/lib/server/session";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { BotStateBadge } from "@/components/status";
import { UsageBar } from "@/components/UsageBar";

export const metadata: Metadata = { title: "Bots" };

export default async function BotsPage() {
  await requireUser();
  const db = getDb();
  const bots = listBots(db);
  const s = getSettings(db);
  const period = currentPeriod();
  return (
    <>
      <PageHeader title="Bots" subtitle={`Cada bot manda una señal cada minuto. Si pasan ${s.botOfflineMinutes} min sin señal, te avisamos (Telegram y aquí).`} />
      {bots.length === 0 ? (
        <Card><EmptyState title="Ningún bot conectado">Ve a la ficha del cliente → pestaña Bots → «Conectar bot» para crear su llave.</EmptyState></Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {bots.map((b) => {
            const c = getClient(db, b.client_id)!;
            const u = clientUsage(db, b.client_id, period);
            return (
              <Link key={b.id} href={`/clientes/${b.client_id}?tab=bots`} className="tarjeta block p-5 transition-colors hover:border-brand-ink/40">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="truncate font-bold">{b.client_name}</div>
                    <div className="truncate text-xs text-ink-soft">{b.name}</div>
                  </div>
                  <BotStateBadge state={b.online_state} />
                </div>
                <div className="mt-4">{c.plan_conversations ? <UsageBar used={u.conversations} included={c.plan_conversations} compact /> : null}</div>
                <dl className="mt-4 grid grid-cols-2 gap-2 text-xs">
                  <div><dt className="text-ink-faint">Última señal</dt><dd className="font-semibold" title={fmtInstant(b.last_seen_at)}>{fmtAgo(b.last_seen_at)}</dd></div>
                  <div><dt className="text-ink-faint">Citas del mes</dt><dd className="cifras font-semibold">{u.appointments_created.toLocaleString("es-MX")}</dd></div>
                  <div><dt className="text-ink-faint">Versión</dt><dd className="mono">{b.last_status ?? "—"}</dd></div>
                  <div><dt className="text-ink-faint">Pases a asesor</dt><dd className="cifras font-semibold">{u.handoffs.toLocaleString("es-MX")}</dd></div>
                </dl>
              </Link>
            );
          })}
        </div>
      )}
    </>
  );
}
