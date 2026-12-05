/**
 * settings.ts — Ajustes editables desde el panel, con valores por defecto.
 */

import type { DB } from "./db";
import { nowIso } from "./time";

export interface Settings {
  /** Tipo de cambio USD→MXN en milésimas (18.000 → 18000). */
  usdMxnRateMilli: number;
  /** Minutos sin señal para considerar caído un bot. */
  botOfflineMinutes: number;
  /** Días antes del vencimiento para avisar de un cobro. */
  dueSoonDays: number;
  /** Días antes de una renovación de gasto para avisar. */
  renewalDays: number;
  /** Datos de Zyntell para mensajes de cobro y reportes. */
  companyName: string;
  companyWhatsapp: string;
  companyEmail: string;
  /** Cómo se paga, para el mensaje de cobro (banco, CLABE…). Texto libre. */
  paymentInstructions: string;
}

export const DEFAULT_SETTINGS: Settings = {
  usdMxnRateMilli: 18000,
  botOfflineMinutes: 10,
  dueSoonDays: 3,
  renewalDays: 15,
  companyName: "Zyntell",
  companyWhatsapp: "479 135 9611",
  companyEmail: "soporte@zyntell.com.mx",
  paymentInstructions: "",
};

const NUMERIC: (keyof Settings)[] = ["usdMxnRateMilli", "botOfflineMinutes", "dueSoonDays", "renewalDays"];

export function getSettings(db: DB): Settings {
  const rows = db.prepare("SELECT key, value FROM settings").all() as { key: string; value: string }[];
  const s: Settings = { ...DEFAULT_SETTINGS };
  for (const r of rows) {
    if (!(r.key in s)) continue;
    const k = r.key as keyof Settings;
    if (NUMERIC.includes(k)) {
      const n = Number(r.value);
      if (Number.isFinite(n)) (s[k] as number) = n;
    } else {
      (s[k] as string) = r.value;
    }
  }
  return s;
}

export function setSetting<K extends keyof Settings>(db: DB, key: K, value: Settings[K]): void {
  db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(key, String(value), nowIso());
}
