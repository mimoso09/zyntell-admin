"use client";

/**
 * Columnas agrupadas por mes (una o dos series), en SVG.
 * - Barras de 24 px máx., punta redondeada de 4 px y base cuadrada; 2 px de aire entre barras.
 * - Pasar el cursor (o enfocar con teclado) sobre un mes muestra todos sus valores.
 * - Leyenda si hay 2 series; tabla con todos los números debajo («Ver tabla»).
 */
import { useEffect, useMemo, useRef, useState } from "react";

export interface Series { key: string; label: string; color: string }
export interface Group { label: string; longLabel: string; values: Record<string, number> }

const money = (cents: number) => new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 }).format(Math.round(cents / 100));
const compactMoney = (cents: number) => {
  const v = cents / 100;
  if (v >= 1000) return `$${(v / 1000).toLocaleString("es-MX", { maximumFractionDigits: v >= 10000 ? 0 : 1 })}K`;
  return `$${Math.round(v).toLocaleString("es-MX")}`;
};
const count = (n: number) => n.toLocaleString("es-MX");

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

export function ColumnChart({
  series, groups, unit, height = 230, reference, ariaLabel, extraRows,
}: {
  series: Series[];
  groups: Group[];
  unit: "money" | "count";
  height?: number;
  /** Línea de referencia (p. ej. conversaciones incluidas en el plan). */
  reference?: { value: number; label: string };
  ariaLabel: string;
  /** Filas extra solo para el detalle y la tabla (p. ej. ganancia). */
  extraRows?: { label: string; values: number[] };
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fmt = unit === "money" ? money : count;
  const fmtAxis = unit === "money" ? compactMoney : count;
  const pad = { top: 18, right: 8, bottom: 26, left: unit === "money" ? 46 : 38 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const max = useMemo(() => {
    const vals = groups.flatMap((g) => series.map((s) => g.values[s.key] ?? 0));
    return niceMax(Math.max(reference?.value ?? 0, ...vals));
  }, [groups, series, reference]);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * max);
  const y = (v: number) => pad.top + innerH - (v / max) * innerH;
  const band = innerW / Math.max(1, groups.length);
  const gap = 2;
  const barW = Math.min(24, (band * 0.62 - gap * (series.length - 1)) / series.length);
  const groupW = barW * series.length + gap * (series.length - 1);

  const bar = (x: number, v: number) => {
    const top = y(v);
    const h = pad.top + innerH - top;
    if (h <= 0.5) return "";
    const r = Math.min(4, h, barW / 2);
    const b = pad.top + innerH;
    return `M${x},${b} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${b} Z`;
  };

  const last = groups.length - 1;
  const tipGroup = hover !== null ? groups[hover] : null;
  const tipX = hover !== null ? pad.left + band * hover + band / 2 : 0;

  return (
    <div>
      {series.length > 1 ? (
        <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-soft" aria-hidden>
          {series.map((s) => (
            <li key={s.key} className="flex items-center gap-1.5"><span className="inline-block size-2.5 rounded-[3px]" style={{ background: s.color }} />{s.label}</li>
          ))}
          {reference ? <li className="flex items-center gap-1.5"><span className="inline-block h-0 w-4 border-t-2 border-dashed border-ink-faint" />{reference.label}</li> : null}
        </ul>
      ) : reference ? (
        <ul className="mb-3 flex gap-4 text-xs text-ink-soft" aria-hidden>
          <li className="flex items-center gap-1.5"><span className="inline-block h-0 w-4 border-t-2 border-dashed border-ink-faint" />{reference.label}</li>
        </ul>
      ) : null}
      <div ref={wrap} className="relative w-full">
        <svg width={width} height={height} role="img" aria-label={ariaLabel} className="block overflow-visible">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.left} x2={width - pad.right} y1={y(t)} y2={y(t)} stroke="var(--chart-grid)" strokeWidth={1} />
              <text x={pad.left - 8} y={y(t)} dy="0.32em" textAnchor="end" className="cifras fill-ink-faint text-[10.5px]">{fmtAxis(t)}</text>
            </g>
          ))}
          {reference ? (
            <line x1={pad.left} x2={width - pad.right} y1={y(reference.value)} y2={y(reference.value)} stroke="var(--ink-faint)" strokeWidth={1.5} strokeDasharray="5 4" />
          ) : null}
          {groups.map((g, i) => {
            const x0 = pad.left + band * i + (band - groupW) / 2;
            const active = hover === i;
            return (
              <g key={g.label} opacity={hover === null || active ? 1 : 0.55}>
                {series.map((s, k) => {
                  const d = bar(x0 + k * (barW + gap), g.values[s.key] ?? 0);
                  return d ? <path key={s.key} d={d} fill={s.color} /> : null;
                })}
                {i === last
                  ? series.map((s, k) => {
                      const v = g.values[s.key] ?? 0;
                      if (!v) return null;
                      const cx = x0 + k * (barW + gap) + barW / 2;
                      return (
                        <text key={s.key} x={cx} y={y(v) - 5} textAnchor="middle" className="cifras fill-ink text-[10.5px] font-semibold">
                          {fmtAxis(v)}
                        </text>
                      );
                    })
                  : null}
                <text x={pad.left + band * i + band / 2} y={height - 8} textAnchor="middle" className={`text-[11px] ${active ? "fill-ink font-semibold" : "fill-ink-soft"}`}>{g.label}</text>
                {/* Zona de cursor y foco: todo el mes, no solo la barra */}
                <rect
                  x={pad.left + band * i} y={pad.top} width={band} height={innerH} fill="transparent" tabIndex={0}
                  aria-label={`${g.longLabel}: ${series.map((s) => `${s.label} ${fmt(g.values[s.key] ?? 0)}`).join(", ")}`}
                  onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}
                  className="cursor-default outline-none"
                />
              </g>
            );
          })}
        </svg>
        {tipGroup ? (
          <div
            className="pointer-events-none absolute top-1 z-10 min-w-40 -translate-x-1/2 rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-lg"
            style={{ left: Math.min(Math.max(tipX, 90), width - 90) }}
            role="status"
          >
            <div className="mb-1 font-semibold text-ink-soft">{tipGroup.longLabel}</div>
            {series.map((s) => (
              <div key={s.key} className="flex items-center justify-between gap-4">
                <span className="flex items-center gap-1.5 text-ink-soft"><span className="inline-block h-0.5 w-3 rounded" style={{ background: s.color }} />{s.label}</span>
                <span className="cifras font-bold text-ink">{fmt(tipGroup.values[s.key] ?? 0)}</span>
              </div>
            ))}
            {extraRows && hover !== null ? (
              <div className="mt-1 flex items-center justify-between gap-4 border-t border-line pt-1">
                <span className="text-ink-soft">{extraRows.label}</span>
                <span className={`cifras font-bold ${extraRows.values[hover] < 0 ? "text-danger-ink" : "text-ink"}`}>{fmt(extraRows.values[hover])}</span>
              </div>
            ) : null}
            {reference ? <div className="mt-1 text-ink-faint">{reference.label}: {fmt(reference.value)}</div> : null}
          </div>
        ) : null}
      </div>
      <details className="mt-2 text-sm">
        <summary className="cursor-pointer text-xs font-semibold text-ink-soft hover:text-brand-ink">Ver tabla</summary>
        <div className="mt-2 overflow-x-auto">
          <table className="tabla">
            <thead><tr><th>Mes</th>{series.map((s) => <th key={s.key} className="num">{s.label}</th>)}{extraRows ? <th className="num">{extraRows.label}</th> : null}</tr></thead>
            <tbody>
              {groups.map((g, i) => (
                <tr key={g.label}>
                  <td>{g.longLabel}</td>
                  {series.map((s) => <td key={s.key} className="num">{fmt(g.values[s.key] ?? 0)}</td>)}
                  {extraRows ? <td className={`num ${extraRows.values[i] < 0 ? "text-danger-ink" : ""}`}>{fmt(extraRows.values[i])}</td> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
