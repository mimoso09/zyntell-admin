/** Lectura segura de campos de formulario. */
import { parseMoney } from "@/lib/money";
import { isDate } from "@/lib/time";

export const str = (fd: FormData, k: string, max = 500): string => String(fd.get(k) ?? "").trim().slice(0, max);

export const optStr = (fd: FormData, k: string, max = 500): string | null => str(fd, k, max) || null;

/** Entero; null si viene vacío; NaN si no es número (las validaciones lo rechazan). */
export function int(fd: FormData, k: string): number | null {
  const v = str(fd, k, 20);
  if (!v) return null;
  return /^-?\d+$/.test(v) ? Number(v) : NaN;
}

/** Dinero en centavos; null si viene vacío; NaN si es inválido. */
export function money(fd: FormData, k: string): number | null {
  const v = str(fd, k, 30);
  if (!v) return null;
  return parseMoney(v) ?? NaN;
}

export function date(fd: FormData, k: string): string | null {
  const v = str(fd, k, 10);
  return v && isDate(v) ? v : v ? "invalida" : null;
}

export const bool = (fd: FormData, k: string): boolean => fd.get(k) === "on" || fd.get(k) === "1" || fd.get(k) === "true";

export function id(fd: FormData, k: string): number | null {
  const v = int(fd, k);
  return v !== null && Number.isSafeInteger(v) && v > 0 ? v : null;
}
