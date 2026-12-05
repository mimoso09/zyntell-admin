/** Piezas visuales del panel (sin estado; sirven en servidor y cliente). */
import Link from "next/link";
import type { ReactNode } from "react";

export function PageHeader({ title, subtitle, actions, back }: { title: string; subtitle?: ReactNode; actions?: ReactNode; back?: { href: string; label: string } }) {
  return (
    <header className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {back ? (
          <Link href={back.href} className="mb-2 inline-flex items-center gap-1 text-sm font-semibold text-ink-soft hover:text-brand-ink">
            ← {back.label}
          </Link>
        ) : null}
        <h1 className="tecnica text-2xl font-extrabold text-ink sm:text-[1.7rem]">{title}</h1>
        {subtitle ? <div className="mt-1 text-sm text-ink-soft">{subtitle}</div> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

export function Card({ title, actions, children, className = "", padded = true, id }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; padded?: boolean; id?: string }) {
  return (
    <section id={id} className={`tarjeta ${className}`}>
      {title || actions ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5">
          {title ? <h2 className="tecnica text-[0.98rem] font-bold text-ink">{title}</h2> : <span />}
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      <div className={padded ? "p-5" : ""}>{children}</div>
    </section>
  );
}

export type Tone = "neutral" | "brand" | "ok" | "warn" | "danger" | "gold";

const TONE: Record<Tone, string> = {
  neutral: "bg-surface-2 text-ink-soft border-line",
  brand: "bg-brand-soft text-brand-ink border-brand-ink/25",
  ok: "bg-ok-soft text-ok-ink border-ok/35",
  warn: "bg-warn-soft text-warn-ink border-warn/35",
  danger: "bg-danger-soft text-danger-ink border-danger/35",
  gold: "bg-gold-soft text-gold-ink border-gold/45",
};

export function Badge({ tone = "neutral", children, dot = false }: { tone?: Tone; children: ReactNode; dot?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-semibold ${TONE[tone]}`}>
      {dot ? <span className="size-1.5 rounded-full bg-current" aria-hidden /> : null}
      {children}
    </span>
  );
}

export function Stat({ label, value, hint, tone = "neutral", href }: { label: string; value: ReactNode; hint?: ReactNode; tone?: Tone; href?: string }) {
  const accent: Record<Tone, string> = {
    neutral: "before:bg-line-strong", brand: "before:bg-brand", ok: "before:bg-ok", warn: "before:bg-warn", danger: "before:bg-danger", gold: "before:bg-gold",
  };
  const body = (
    <div className={`tarjeta relative h-full overflow-hidden p-4 before:absolute before:inset-y-0 before:left-0 before:w-1 ${accent[tone]} ${href ? "transition-colors hover:border-brand-ink/40" : ""}`}>
      <div className="rotulo">{label}</div>
      <div className="tecnica cifras mt-1.5 text-[1.45rem] font-extrabold leading-tight text-ink">{value}</div>
      {hint ? <div className="mt-1 text-xs text-ink-soft">{hint}</div> : null}
    </div>
  );
  return href ? <Link href={href} className="block h-full">{body}</Link> : body;
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-10 text-center">
      <p className="tecnica font-bold text-ink">{title}</p>
      {children ? <p className="mt-1 max-w-md text-sm text-ink-soft">{children}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function Field({ label, htmlFor, help, children, className = "" }: { label: string; htmlFor: string; help?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <label htmlFor={htmlFor} className="etiqueta">{label}</label>
      {children}
      {help ? <p className="ayuda">{help}</p> : null}
    </div>
  );
}

export function Tabs({ tabs, current }: { tabs: { key: string; label: ReactNode; href: string }[]; current: string }) {
  return (
    <nav className="-mx-1 mb-5 flex gap-1 overflow-x-auto border-b border-line px-1" aria-label="Secciones">
      {tabs.map((t) => {
        const on = t.key === current;
        return (
          <Link
            key={t.key}
            href={t.href}
            aria-current={on ? "page" : undefined}
            className={`-mb-px inline-flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-semibold ${on ? "border-gold text-ink" : "border-transparent text-ink-soft hover:text-ink"}`}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}

/** Tabla con desplazamiento horizontal en el celular. */
export function TableWrap({ children }: { children: ReactNode }) {
  return <div className="-mx-px overflow-x-auto">{children}</div>;
}

export function KeyValue({ items }: { items: { k: string; v: ReactNode }[] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
      {items.map((i) => (
        <div key={i.k} className="min-w-0">
          <dt className="rotulo">{i.k}</dt>
          <dd className="mt-0.5 break-words text-sm text-ink">{i.v ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}
