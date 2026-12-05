import Link from "next/link";
import { Bell, LogOut } from "lucide-react";
import MarcaZyntell from "@/components/MarcaZyntell";
import { BottomNav, SideNav } from "@/components/Nav";
import { getDb } from "@/lib/db";
import { unseenCount } from "@/lib/alerts";
import { requireUser } from "@/lib/server/session";
import { logoutAction } from "../(acceso)/actions";

export default async function PanelLayout({ children }: { children: React.ReactNode }) {
  const { user } = await requireUser();
  const alerts = unseenCount(getDb());
  const initials = user.name.split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase();
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[15.5rem_1fr]">
      {/* Barra lateral (computadora) */}
      <aside className="sticky top-0 hidden h-dvh flex-col border-r border-line bg-surface px-3 py-5 lg:flex">
        <Link href="/" className="mb-6 flex items-center gap-2.5 px-2">
          <MarcaZyntell size={34} />
          <div>
            <div className="tecnica text-[1.05rem] font-extrabold leading-none">Zyntell</div>
            <div className="rotulo mt-1 !text-[0.6rem]">Administración</div>
          </div>
        </Link>
        <SideNav alerts={alerts} />
        <div className="mt-auto flex items-center gap-2.5 rounded-lg border border-line px-2.5 py-2">
          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-brand-soft text-xs font-bold text-brand-ink">{initials}</span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold">{user.name}</div>
            <div className="truncate text-xs text-ink-soft">{user.email}</div>
          </div>
          <form action={logoutAction}>
            <button type="submit" className="rounded-md p-1.5 text-ink-soft hover:bg-surface-2 hover:text-danger-ink" aria-label="Cerrar sesión" title="Cerrar sesión">
              <LogOut className="size-4" aria-hidden />
            </button>
          </form>
        </div>
      </aside>

      <div className="min-w-0">
        {/* Barra superior (celular) */}
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-line bg-surface/95 px-4 py-2.5 backdrop-blur lg:hidden">
          <Link href="/" className="flex items-center gap-2">
            <MarcaZyntell size={28} />
            <span className="tecnica font-extrabold">Zyntell</span>
          </Link>
          <Link href="/avisos" className="relative rounded-md p-2 text-ink-soft hover:bg-surface-2" aria-label={`Avisos${alerts.total ? `: ${alerts.total} sin ver` : ""}`}>
            <Bell className="size-5" aria-hidden />
            {alerts.total > 0 ? (
              <span className={`absolute right-1 top-1 min-w-4 rounded-full px-1 text-center text-[0.6rem] font-bold leading-4 ${alerts.urgent ? "bg-danger text-white" : "bg-gold text-[#241a02]"}`}>
                {alerts.total > 9 ? "9+" : alerts.total}
              </span>
            ) : null}
          </Link>
        </header>
        <main className="mx-auto w-full max-w-[78rem] px-4 pb-28 pt-6 sm:px-6 lg:px-10 lg:pb-12 lg:pt-9">{children}</main>
      </div>
      <BottomNav alerts={alerts} />
    </div>
  );
}
