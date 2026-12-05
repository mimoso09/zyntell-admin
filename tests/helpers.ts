/** Utilidades de prueba: base en memoria, reloj fijo y un actor. */
import { openDb, type DB } from "../src/lib/db";
import type { Actor } from "../src/lib/audit";
import { ensureDefaultPlans, getPlanByCode } from "../src/lib/plans";
import { setNowForTest } from "../src/lib/time";
import { createClient, type ClientInput } from "../src/lib/clients";

export function freshDb(): DB {
  const db = openDb(":memory:");
  ensureDefaultPlans(db);
  return db;
}

/** Fija el reloj a una hora de México (−06:00). "2026-12-05 10:00" → 16:00 UTC. */
export function setMxNow(local: string): void {
  const [d, t = "12:00"] = local.split(" ");
  setNowForTest(`${d}T${t}:00-06:00`);
}

export const ACTOR: Actor = { userId: null, name: "Prueba" };

export function makeClient(db: DB, over: Partial<ClientInput> = {}, status: "implementacion" | "activo" = "implementacion"): number {
  const premium = getPlanByCode(db, "premium")!;
  const r = createClient(db, ACTOR, {
    name: "Clínica de prueba", planId: premium.id, monthlyCents: premium.monthly_cents, freeFirstMonth: false,
    billingDay: 5, graceDays: 10, ...over,
  }, { status });
  if (!r.ok) throw new Error(r.error);
  return r.id;
}
