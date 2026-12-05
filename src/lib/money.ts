/**
 * Dinero en centavos enteros (nunca flotantes). Pesos mexicanos salvo que se
 * diga otra cosa; los gastos en dólares se convierten con el tipo de cambio
 * de Ajustes al registrarse.
 */

const MXN = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", minimumFractionDigits: 2 });
const MXN0 = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 });
const USD = new Intl.NumberFormat("es-MX", { style: "currency", currency: "USD", currencyDisplay: "code", minimumFractionDigits: 2 });

/** 169900 → "$1,699.00" */
export function fmtMoney(cents: number, currency: "MXN" | "USD" = "MXN"): string {
  const v = cents / 100;
  return currency === "USD" ? USD.format(v) : MXN.format(v);
}

/** 169900 → "$1,699" (sin centavos si son cero) */
export function fmtMoneyShort(cents: number): string {
  return cents % 100 === 0 ? MXN0.format(cents / 100) : MXN.format(cents / 100);
}

/**
 * Texto capturado → centavos. Acepta "1699", "1,699", "1699.5", "$1,699.50".
 * Devuelve null si no es un monto válido (negativos y más de 2 decimales no).
 */
export function parseMoney(input: unknown): number | null {
  if (typeof input !== "string" && typeof input !== "number") return null;
  const s = String(input).trim().replace(/^\$/, "").replace(/\s/g, "");
  if (!/^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/.test(s)) return null;
  const [ent, dec = ""] = s.replace(/,/g, "").split(".");
  const cents = Number(ent) * 100 + Number(dec.padEnd(2, "0"));
  return Number.isSafeInteger(cents) && cents <= 100_000_000_00 ? cents : null;
}

/** Centavos → texto para un campo editable ("1699.00"). */
export function centsToInput(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return "";
  return (cents / 100).toFixed(2);
}

/** USD (centavos) → MXN (centavos) con el tipo de cambio en milésimas (18.250 → 18250). */
export function usdToMxnCents(usdCents: number, rateMilli: number): number {
  return Math.round((usdCents * rateMilli) / 1000);
}
