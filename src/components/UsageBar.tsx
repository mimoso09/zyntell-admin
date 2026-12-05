/** Barra de uso del plan: conversaciones usadas contra incluidas. */
export function UsageBar({ used, included, compact = false }: { used: number; included: number; compact?: boolean }) {
  const pct = included > 0 ? (used / included) * 100 : 0;
  const tone = pct >= 100 ? "bg-danger" : pct >= 80 ? "bg-warn" : "bg-brand";
  const text = pct >= 100 ? "text-danger-ink" : pct >= 80 ? "text-warn-ink" : "text-ink-soft";
  return (
    <div>
      <div className={`flex items-baseline justify-between gap-2 ${compact ? "text-xs" : "text-sm"}`}>
        <span className="cifras font-semibold text-ink">{used.toLocaleString("es-MX")} <span className="font-normal text-ink-soft">/ {included.toLocaleString("es-MX")}</span></span>
        <span className={`cifras font-semibold ${text}`}>{Math.floor(pct)} %</span>
      </div>
      <div className={`mt-1 overflow-hidden rounded-full bg-surface-3 ${compact ? "h-1.5" : "h-2.5"}`} role="meter" aria-valuemin={0} aria-valuemax={included} aria-valuenow={used} aria-label="Conversaciones del mes">
        <div className={`h-full rounded-full ${tone}`} style={{ width: `${Math.min(100, pct)}%` }} />
      </div>
    </div>
  );
}
