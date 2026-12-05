import type { Metadata } from "next";
import Link from "next/link";
import { CircleAlert, CircleCheck, Info, TriangleAlert, Send } from "lucide-react";
import { getDb } from "@/lib/db";
import { KIND_LABEL, listOpenAlerts, listRecentAlerts, telegramConfig, type Alert } from "@/lib/alerts";
import { fmtInstant } from "@/lib/time";
import { requireUser } from "@/lib/server/session";
import { ActionForm, SubmitButton } from "@/components/forms";
import { Badge, Card, EmptyState, PageHeader } from "@/components/ui";
import { markAllSeenAction, testTelegramAction } from "../actions";

export const metadata: Metadata = { title: "Avisos" };

const ICON = { urgente: CircleAlert, aviso: TriangleAlert, info: Info } as const;
const TONE = { urgente: "text-danger-ink", aviso: "text-warn-ink", info: "text-brand-ink" } as const;

function Row({ a, resolved }: { a: Alert; resolved?: boolean }) {
  const Icon = a.kind === "bot_en_linea" ? CircleCheck : ICON[a.severity];
  const body = (
    <div className="flex items-start gap-3 px-5 py-3.5">
      <Icon className={`mt-0.5 size-5 shrink-0 ${a.kind === "bot_en_linea" ? "text-ok-ink" : resolved ? "text-ink-faint" : TONE[a.severity]}`} aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`font-semibold ${resolved ? "text-ink-soft" : ""}`}>{a.title}</span>
          {!a.seen_at && !resolved ? <span className="size-2 rounded-full bg-gold" aria-label="sin ver" /> : null}
        </div>
        {a.body ? <p className="mt-0.5 text-sm text-ink-soft">{a.body}</p> : null}
        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-ink-faint">
          <span>{KIND_LABEL[a.kind] ?? a.kind}</span>·<span>{fmtInstant(a.created_at)}</span>
          {resolved && a.resolved_at && !a.one_shot ? <>·<span>resuelto {fmtInstant(a.resolved_at)}</span></> : null}
          {a.telegram_sent_at ? <>·<span>enviado a Telegram</span></> : a.telegram_error ? <>·<span className="text-danger-ink">Telegram: {a.telegram_error}</span></> : null}
        </div>
      </div>
    </div>
  );
  return <li>{a.href ? <Link href={a.href} className="block hover:bg-surface-2/60">{body}</Link> : body}</li>;
}

export default async function AlertsPage() {
  await requireUser();
  const db = getDb();
  const open = listOpenAlerts(db);
  const recent = listRecentAlerts(db, 30);
  const tg = telegramConfig();
  return (
    <>
      <PageHeader
        title="Avisos"
        subtitle={tg ? "También llegan a Telegram (urgentes a cualquier hora; los demás de 8:00 a 21:00)." : "Telegram aún no está configurado: los avisos solo se ven aquí."}
        actions={
          <>
            <ActionForm action={testTelegramAction}><SubmitButton className="boton-borde" pendingText="Enviando…"><Send className="size-4" aria-hidden />Probar Telegram</SubmitButton></ActionForm>
            {open.some((a) => !a.seen_at) ? <form action={markAllSeenAction}><button type="submit" className="boton-borde">Marcar todo como visto</button></form> : null}
          </>
        }
      />
      <Card title={<span className="flex items-center gap-2">Abiertos <Badge tone={open.some((a) => a.severity === "urgente") ? "danger" : "neutral"}>{open.length}</Badge></span>} padded={open.length === 0}>
        {open.length === 0 ? <EmptyState title="Todo en orden">No hay nada pendiente. Los avisos se cierran solos cuando se resuelven (se paga, vuelve la señal…).</EmptyState> : <ul className="divide-y divide-line">{open.map((a) => <Row key={a.id} a={a} />)}</ul>}
      </Card>
      <Card title="Recientes" className="mt-6" padded={recent.length === 0}>
        {recent.length === 0 ? <EmptyState title="Sin historial todavía" /> : <ul className="divide-y divide-line">{recent.map((a) => <Row key={a.id} a={a} resolved />)}</ul>}
      </Card>
    </>
  );
}
