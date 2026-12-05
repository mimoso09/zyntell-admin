/**
 * plans.ts — Planes que vende Zyntell (precios sin IVA).
 */

import type { DB } from "./db";
import { audit, type Actor } from "./audit";
import { fmtMoney } from "./money";

export interface Plan {
  id: number;
  code: string;
  name: string;
  monthly_cents: number;
  implementation_cents: number;
  conversations: number;
  adjustments: number;
  overage_block: number;
  overage_block_cents: number;
  sort: number;
  active: number;
}

export const DEFAULT_PLANS: Omit<Plan, "id" | "active">[] = [
  { code: "basico", name: "Básico", monthly_cents: 69_900, implementation_cents: 119_900, conversations: 300, adjustments: 1, overage_block: 100, overage_block_cents: 10_000, sort: 1 },
  { code: "profesional", name: "Profesional", monthly_cents: 149_900, implementation_cents: 249_900, conversations: 800, adjustments: 2, overage_block: 100, overage_block_cents: 10_000, sort: 2 },
  { code: "premium", name: "Premium", monthly_cents: 169_900, implementation_cents: 279_900, conversations: 1000, adjustments: 4, overage_block: 100, overage_block_cents: 10_000, sort: 3 },
];

export function listPlans(db: DB, includeInactive = false): Plan[] {
  return db.prepare(`SELECT * FROM plans ${includeInactive ? "" : "WHERE active = 1"} ORDER BY sort, id`).all() as Plan[];
}

export function getPlan(db: DB, id: number): Plan | undefined {
  return db.prepare("SELECT * FROM plans WHERE id = ?").get(id) as Plan | undefined;
}

export function getPlanByCode(db: DB, code: string): Plan | undefined {
  return db.prepare("SELECT * FROM plans WHERE code = ?").get(code) as Plan | undefined;
}

export function ensureDefaultPlans(db: DB): void {
  const ins = db.prepare(
    `INSERT OR IGNORE INTO plans (code, name, monthly_cents, implementation_cents, conversations, adjustments, overage_block, overage_block_cents, sort)
     VALUES (@code, @name, @monthly_cents, @implementation_cents, @conversations, @adjustments, @overage_block, @overage_block_cents, @sort)`
  );
  for (const p of DEFAULT_PLANS) ins.run(p);
}

export interface PlanInput {
  monthlyCents: number;
  implementationCents: number;
  conversations: number;
  adjustments: number;
  overageBlock: number;
  overageBlockCents: number;
}

/** Cambia el precio de lista. No toca a los clientes actuales: cada uno guarda su propia mensualidad. */
export function updatePlan(db: DB, actor: Actor, id: number, u: PlanInput): { ok: true } | { ok: false; error: string } {
  const p = getPlan(db, id);
  if (!p) return { ok: false, error: "Plan no encontrado." };
  const ints = [u.monthlyCents, u.implementationCents, u.conversations, u.adjustments, u.overageBlockCents];
  if (ints.some((n) => !Number.isSafeInteger(n) || n < 0)) return { ok: false, error: "Revisa los números del plan." };
  if (!Number.isSafeInteger(u.overageBlock) || u.overageBlock <= 0) return { ok: false, error: "El bloque de excedente debe ser mayor a 0." };
  db.transaction(() => {
    db.prepare(
      `UPDATE plans SET monthly_cents = ?, implementation_cents = ?, conversations = ?, adjustments = ?,
       overage_block = ?, overage_block_cents = ? WHERE id = ?`
    ).run(u.monthlyCents, u.implementationCents, u.conversations, u.adjustments, u.overageBlock, u.overageBlockCents, id);
    const changes: string[] = [];
    if (p.monthly_cents !== u.monthlyCents) changes.push(`mensualidad ${fmtMoney(p.monthly_cents)} → ${fmtMoney(u.monthlyCents)}`);
    if (p.implementation_cents !== u.implementationCents) changes.push(`implementación ${fmtMoney(p.implementation_cents)} → ${fmtMoney(u.implementationCents)}`);
    if (p.conversations !== u.conversations) changes.push(`conversaciones ${p.conversations} → ${u.conversations}`);
    if (p.adjustments !== u.adjustments) changes.push(`ajustes ${p.adjustments} → ${u.adjustments}`);
    if (p.overage_block !== u.overageBlock || p.overage_block_cents !== u.overageBlockCents) {
      changes.push(`excedente ${fmtMoney(p.overage_block_cents)}/${p.overage_block} → ${fmtMoney(u.overageBlockCents)}/${u.overageBlock}`);
    }
    audit(db, actor, {
      action: "editar", entityType: "plan", entityId: id,
      summary: `Editó el plan ${p.name}${changes.length ? ": " + changes.join("; ") : " (sin cambios)"}`,
    });
  })();
  return { ok: true };
}
