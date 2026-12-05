/**
 * seed.ts — Datos iniciales. Se cargan UNA vez, la primera vez que arranca
 * con la base vacía (bandera seed_v1 en worker_state). Si luego se borran o
 * editan desde el panel, no se vuelven a crear.
 *
 * Lo que no se sabe con certeza queda marcado «por confirmar» en las notas.
 */

import type { DB } from "./db";
import { SYSTEM } from "./audit";
import { addCharge, recordPayment } from "./billing";
import { createClient } from "./clients";
import { addRecurring } from "./expenses";
import { ensureDefaultPlans, getPlanByCode } from "./plans";
import { createProspect } from "./prospects";

const SEED_FLAG = "seed_v1";

export function seedIfEmpty(db: DB): boolean {
  return db.transaction((): boolean => {
    ensureDefaultPlans(db);
    if (db.prepare("SELECT 1 FROM worker_state WHERE key = ?").get(SEED_FLAG)) return false;
    const hasData = db.prepare("SELECT (SELECT COUNT(*) FROM clients) + (SELECT COUNT(*) FROM prospects) + (SELECT COUNT(*) FROM recurring_expenses) AS n").get() as { n: number };
    if (hasData.n === 0) seedData(db);
    db.prepare("INSERT INTO worker_state (key, value) VALUES (?, ?)").run(SEED_FLAG, new Date().toISOString());
    return hasData.n === 0;
  }).immediate();
}

function must<T extends { ok: boolean }>(r: T, what: string): T & { ok: true } {
  if (!r.ok) throw new Error(`Seed: ${what}: ${(r as unknown as { error: string }).error}`);
  return r as T & { ok: true };
}

function seedData(db: DB): void {
  const premium = getPlanByCode(db, "premium")!;

  // Gastos fijos de Zyntell.
  const porConfirmar = "Fecha de cargo por confirmar; ajústala aquí cuando la tengas.";
  must(addRecurring(db, SYSTEM, { clientId: null, category: "infraestructura", concept: "Servidor VPS (Hostinger)", amountCents: 38_200, currency: "MXN", every: "mensual", nextDate: "2026-12-01", notes: porConfirmar }), "VPS");
  must(addRecurring(db, SYSTEM, { clientId: null, category: "software", concept: "Licencia de EasyPanel", amountCents: 1_397, currency: "USD", every: "mensual", nextDate: "2026-12-01", notes: porConfirmar }), "EasyPanel");
  must(addRecurring(db, SYSTEM, { clientId: null, category: "dominio_correo", concept: "Dominio zyntell.com.mx", amountCents: 61_300, currency: "MXN", every: "anual", nextDate: "2027-05-01", notes: "Se renueva en mayo de 2027; día exacto por confirmar." }), "Dominio");
  must(addRecurring(db, SYSTEM, { clientId: null, category: "dominio_correo", concept: "Correo de Zyntell", amountCents: 33_500, currency: "MXN", every: "anual", nextDate: "2027-05-01", notes: "Se renueva en mayo; día exacto por confirmar." }), "Correo");

  // Pro Pigment Luxxe: Premium, primer mes gratis, plazo de 3 meses; en implementación.
  const ppl = must(createClient(db, SYSTEM, {
    name: "Pro Pigment Luxxe", businessType: "Clínica", planId: premium.id, monthlyCents: premium.monthly_cents,
    termMonths: 3, freeFirstMonth: true, billingDay: 5, graceDays: 10,
    notes: "Promoción: primer mes gratis y plazo mínimo de 3 meses. Implementación de $3,870 (incluye integración con Huli) en dos pagos de $1,935. El excedente se cobra el mes siguiente.",
  }), "Pro Pigment Luxxe");
  const anticipo = must(addCharge(db, SYSTEM, {
    clientId: ppl.id, kind: "implementacion", concept: "Implementación — anticipo (50 %, incluye Huli)", amountCents: 193_500, dueDate: "2026-12-05",
  }), "anticipo");
  must(addCharge(db, SYSTEM, {
    clientId: ppl.id, kind: "implementacion", concept: "Implementación — liquidación (50 %)", amountCents: 193_500, dueDate: null, dueNote: "Al entregar",
  }), "liquidación");
  must(recordPayment(db, SYSTEM, {
    chargeId: anticipo.id, amountCents: 193_500, paidOn: "2026-12-05", method: "otro", notes: "Fecha y forma de pago por confirmar.",
  }, "2026-12-05"), "pago del anticipo");

  // Centro de Solidaridad: prospecto con demo el martes 8 de diciembre.
  must(createProspect(db, SYSTEM, {
    businessName: "Centro de Solidaridad", businessType: "Centro de salud", planId: null, quotedMonthlyCents: null, quotedImplementationCents: null,
    nextStep: "Demo de Medicina con Microsoft 365", nextStepOn: "2026-12-08",
    notes: "Demo solo del área de Medicina, con la agenda de Microsoft 365 / Teams. Plan y monto por definir.",
  }), "Centro de Solidaridad");
}
