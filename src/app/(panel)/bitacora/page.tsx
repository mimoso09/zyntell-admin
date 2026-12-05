import type { Metadata } from "next";
import Link from "next/link";
import { Search } from "lucide-react";
import { getDb } from "@/lib/db";
import { listAudit } from "@/lib/audit";
import { fmtInstant } from "@/lib/time";
import { requireUser } from "@/lib/server/session";
import { Card, EmptyState, PageHeader } from "@/components/ui";

export const metadata: Metadata = { title: "Bitácora" };

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ q?: string; antes?: string }> }) {
  await requireUser();
  const sp = await searchParams;
  const q = (sp.q ?? "").trim().slice(0, 80);
  const before = Number(sp.antes) || undefined;
  const rows = listAudit(getDb(), { q: q || undefined, before, limit: 50 });
  const next = rows.length === 50 ? rows[rows.length - 1].id : null;
  return (
    <>
      <PageHeader title="Bitácora" subtitle="Quién cambió qué y cuándo. No se puede editar ni borrar." />
      <form className="mb-4 flex max-w-md gap-2" role="search">
        <input name="q" defaultValue={q} placeholder="Buscar: pago, Cristo, Pro Pigment…" className="campo" aria-label="Buscar en la bitácora" />
        <button type="submit" className="boton-borde" aria-label="Buscar"><Search className="size-4" aria-hidden /></button>
      </form>
      <Card padded={rows.length === 0}>
        {rows.length === 0 ? <EmptyState title="Sin resultados" /> : (
          <ol className="divide-y divide-line">
            {rows.map((r) => (
              <li key={r.id} className="grid grid-cols-1 gap-1 px-5 py-3 text-sm sm:grid-cols-[10rem_1fr]">
                <div className="cifras text-xs text-ink-faint sm:pt-0.5">{fmtInstant(r.at)}</div>
                <div>
                  <div>{r.summary}</div>
                  <div className="mt-0.5 text-xs text-ink-soft">
                    {r.actor}{r.client_name ? <> · <Link href={`/clientes/${r.client_id}`} className="enlace font-normal">{r.client_name}</Link></> : null}
                  </div>
                </div>
              </li>
            ))}
          </ol>
        )}
      </Card>
      {next ? <div className="mt-4 text-center"><Link href={`/bitacora?${new URLSearchParams({ ...(q ? { q } : {}), antes: String(next) })}`} className="boton-borde">Ver más antiguos</Link></div> : null}
    </>
  );
}
