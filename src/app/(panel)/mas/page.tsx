import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, LogOut } from "lucide-react";
import { MOBILE_NAV, NAV } from "@/components/nav-items";
import { requireUser } from "@/lib/server/session";
import { PageHeader } from "@/components/ui";
import { logoutAction } from "../../(acceso)/actions";

export const metadata: Metadata = { title: "Más" };

export default async function MorePage() {
  const { user } = await requireUser();
  return (
    <>
      <PageHeader title="Más" subtitle={`${user.name} · ${user.email}`} />
      <ul className="tarjeta divide-y divide-line">
        {NAV.filter((n) => !MOBILE_NAV.includes(n.href)).map(({ href, label, icon: Icon }) => (
          <li key={href}>
            <Link href={href} className="flex items-center gap-3 px-5 py-4 font-semibold hover:bg-surface-2/60">
              <Icon className="size-5 text-ink-soft" aria-hidden />{label}<ChevronRight className="ml-auto size-4 text-ink-faint" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
      <form action={logoutAction} className="mt-6">
        <button type="submit" className="boton-borde boton-peligro w-full"><LogOut className="size-4" aria-hidden />Cerrar sesión</button>
      </form>
    </>
  );
}
