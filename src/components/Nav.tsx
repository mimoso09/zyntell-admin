"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Ellipsis } from "lucide-react";
import { MOBILE_NAV as MOBILE, NAV } from "./nav-items";

function isActive(path: string, href: string) {
  return href === "/" ? path === "/" : path === href || path.startsWith(href + "/");
}

function Count({ n, urgent }: { n: number; urgent: number }) {
  if (n <= 0) return null;
  return (
    <span className={`ml-auto inline-flex min-w-5 items-center justify-center rounded-full px-1.5 text-[0.68rem] font-bold leading-5 ${urgent > 0 ? "bg-danger text-white" : "bg-gold text-[#241a02]"}`}>
      {n > 99 ? "99+" : n}
    </span>
  );
}

export function SideNav({ alerts }: { alerts: { total: number; urgent: number } }) {
  const path = usePathname();
  return (
    <nav aria-label="Principal" className="flex flex-col gap-0.5">
      {NAV.map(({ href, label, icon: Icon }) => {
        const on = isActive(path, href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={on ? "page" : undefined}
            className={`group relative flex items-center gap-3 rounded-lg px-3 py-2 text-[0.92rem] font-semibold transition-colors ${
              on ? "bg-surface-2 text-ink" : "text-ink-soft hover:bg-surface-2/70 hover:text-ink"
            }`}
          >
            {on ? <span className="absolute inset-y-1.5 left-0 w-[3px] rounded-full bg-gold" aria-hidden /> : null}
            <Icon className={`size-[18px] ${on ? "text-brand-ink" : ""}`} aria-hidden />
            {label}
            {href === "/avisos" ? <Count n={alerts.total} urgent={alerts.urgent} /> : null}
          </Link>
        );
      })}
    </nav>
  );
}

export function BottomNav({ alerts }: { alerts: { total: number; urgent: number } }) {
  const path = usePathname();
  const items = NAV.filter((n) => MOBILE.includes(n.href));
  const moreActive = !items.some((n) => isActive(path, n.href));
  return (
    <nav aria-label="Principal" className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
      <ul className="mx-auto grid max-w-lg grid-cols-5">
        {items.map(({ href, label, icon: Icon }) => {
          const on = isActive(path, href);
          return (
            <li key={href}>
              <Link href={href} aria-current={on ? "page" : undefined} className={`flex flex-col items-center gap-0.5 py-2 text-[0.68rem] font-semibold ${on ? "text-brand-ink" : "text-ink-soft"}`}>
                <Icon className="size-5" aria-hidden />
                {label}
              </Link>
            </li>
          );
        })}
        <li>
          <Link href="/mas" aria-current={moreActive ? "page" : undefined} className={`relative flex flex-col items-center gap-0.5 py-2 text-[0.68rem] font-semibold ${moreActive ? "text-brand-ink" : "text-ink-soft"}`}>
            <Ellipsis className="size-5" aria-hidden />
            Más
            {alerts.total > 0 ? <span className={`absolute right-[30%] top-1.5 size-2 rounded-full ${alerts.urgent ? "bg-danger" : "bg-gold"}`} aria-label={`${alerts.total} avisos`} /> : null}
          </Link>
        </li>
      </ul>
    </nav>
  );
}
