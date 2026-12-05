import { test } from "node:test";
import assert from "node:assert/strict";
import { ACTOR, freshDb, makeClient, setMxNow } from "./helpers";
import {
  addCharge, addOverageCharge, cancelCharge, chargeStatus, clientBalance, computeOverage, ensureMonthlyCharges, getCharge, listCharges,
  overageFor, recordPayment, updateCharge, voidPayment,
} from "../src/lib/billing";
import { setClientStatus, updateClient, getClient } from "../src/lib/clients";
import { createBot } from "../src/lib/bots";
import { getPlanByCode } from "../src/lib/plans";
import { listAudit } from "../src/lib/audit";

function monthly(db: ReturnType<typeof freshDb>, clientId: number) {
  return listCharges(db, { clientId }).filter((c) => c.kind === "mensualidad").sort((a, b) => (a.period! < b.period! ? -1 : 1));
}

test("mensualidades: primer mes gratis, vence el día de inicio si es después del día de cobro, y se generan 10 días antes", () => {
  const db = freshDb();
  setMxNow("2026-12-10 09:00");
  const id = makeClient(db, { serviceStart: "2026-12-10", freeFirstMonth: true }, "activo");
  assert.equal(ensureMonthlyCharges(db, "2026-12-10"), 1);
  let m = monthly(db, id);
  assert.equal(m.length, 1);
  assert.equal(m[0].period, "2026-12");
  assert.equal(m[0].amount_cents, 0);
  assert.equal(m[0].due_date, "2026-12-10");
  assert.match(m[0].concept, /primer mes gratis/);
  assert.equal(chargeStatus(m[0], "2026-12-20", 3), "sin_costo");

  assert.equal(ensureMonthlyCharges(db, "2026-12-25"), 0, "enero vence en 11 días: aún no");
  assert.equal(ensureMonthlyCharges(db, "2026-12-26"), 1, "enero vence en 10 días: se genera");
  assert.equal(ensureMonthlyCharges(db, "2026-12-26"), 0, "idempotente");
  m = monthly(db, id);
  assert.deepEqual(m.map((c) => [c.period, c.amount_cents, c.due_date]), [["2026-12", 0, "2026-12-10"], ["2027-01", 169_900, "2027-01-05"]]);
  const r = updateClient(db, ACTOR, id, {
    name: "Clínica de prueba", planId: getClient(db, id)!.plan_id, monthlyCents: 169_900, freeFirstMonth: true, billingDay: 5, graceDays: 10,
    serviceStart: "2026-12-15",
  });
  assert.equal(r.ok, false, "con mensualidades generadas no se mueve el inicio");
});

test("mensualidades: si el proceso estuvo apagado, se ponen al día sin duplicar", () => {
  const db = freshDb();
  setMxNow("2027-04-01");
  const id = makeClient(db, { serviceStart: "2027-01-03" }, "activo");
  assert.equal(ensureMonthlyCharges(db, "2027-04-01"), 4, "enero a abril");
  assert.deepEqual(monthly(db, id).map((c) => c.due_date), ["2027-01-05", "2027-02-05", "2027-03-05", "2027-04-05"]);
  assert.equal(ensureMonthlyCharges(db, "2027-04-01"), 0);
});

test("mensualidades: no se generan en implementación ni suspendido, y una cancelada no vuelve", () => {
  const db = freshDb();
  setMxNow("2027-01-01");
  const id = makeClient(db, {}, "implementacion");
  assert.equal(ensureMonthlyCharges(db, "2027-01-01"), 0);
  assert.equal(setClientStatus(db, ACTOR, id, "activo").ok, false, "activar pide fecha de inicio");
  assert.ok(setClientStatus(db, ACTOR, id, "activo", { serviceStart: "2027-01-01" }).ok);
  assert.equal(ensureMonthlyCharges(db, "2027-01-01"), 1);
  const jan = monthly(db, id)[0];
  assert.ok(cancelCharge(db, ACTOR, jan.id, "Se acordó no cobrar enero").ok);
  assert.equal(ensureMonthlyCharges(db, "2027-01-02"), 0, "la cancelada no se regenera");
  assert.ok(setClientStatus(db, ACTOR, id, "suspendido", { reason: "Falta de pago" }).ok);
  assert.equal(ensureMonthlyCharges(db, "2027-03-01"), 0, "suspendido: nada nuevo");
  assert.equal(updateClient(db, ACTOR, id, {
    name: "Clínica de prueba", planId: getClient(db, id)!.plan_id, monthlyCents: 169_900, freeFirstMonth: false, billingDay: 5, graceDays: 10,
    serviceStart: "2027-02-01",
  }).ok, true, "la única mensualidad está cancelada: sí se puede mover el inicio");
});

test("estado de un cobro: por vencer, vencido, pagado; saldo del cliente", () => {
  const db = freshDb();
  setMxNow("2027-01-02");
  const id = makeClient(db, { serviceStart: "2027-01-01" }, "activo");
  ensureMonthlyCharges(db, "2027-01-02");
  const c = monthly(db, id)[0];
  assert.equal(chargeStatus(c, "2027-01-01", 3), "pendiente");
  assert.equal(chargeStatus(c, "2027-01-02", 3), "por_vencer");
  assert.equal(chargeStatus(c, "2027-01-05", 3), "por_vencer");
  assert.equal(chargeStatus(c, "2027-01-06", 3), "vencido");

  const liq = addCharge(db, ACTOR, { clientId: id, kind: "implementacion", concept: "Implementación — liquidación", amountCents: 100_000, dueDate: null, dueNote: "Al entregar" });
  assert.ok(liq.ok);
  const b = clientBalance(listCharges(db, { clientId: id }), "2027-01-09");
  assert.deepEqual([b.overdueCents, b.upcomingCents, b.undatedCents, b.maxDaysOverdue], [169_900, 0, 100_000, 4]);
});

test("pagos: no pasan de lo que falta, no son futuros, liquidan; anular devuelve el saldo", () => {
  const db = freshDb();
  setMxNow("2027-01-10");
  const id = makeClient(db, { serviceStart: "2027-01-01" }, "activo");
  ensureMonthlyCharges(db, "2027-01-10");
  const c = monthly(db, id)[0];
  assert.equal(recordPayment(db, ACTOR, { chargeId: c.id, amountCents: 200_000, paidOn: "2027-01-10", method: "transferencia" }).ok, false);
  assert.equal(recordPayment(db, ACTOR, { chargeId: c.id, amountCents: 1000, paidOn: "2027-01-11", method: "transferencia" }).ok, false);
  assert.equal(recordPayment(db, ACTOR, { chargeId: c.id, amountCents: 0, paidOn: "2027-01-10", method: "transferencia" }).ok, false);
  const p1 = recordPayment(db, ACTOR, { chargeId: c.id, amountCents: 100_000, paidOn: "2027-01-08", method: "transferencia", reference: "SPEI 123" });
  assert.ok(p1.ok);
  assert.equal(chargeStatus(getCharge(db, c.id)!, "2027-01-10", 3), "vencido", "parcial sigue vencido");
  const p2 = recordPayment(db, ACTOR, { chargeId: c.id, amountCents: 69_900, paidOn: "2027-01-10", method: "efectivo" });
  assert.ok(p2.ok);
  assert.equal(chargeStatus(getCharge(db, c.id)!, "2027-01-10", 3), "pagado");
  assert.equal(recordPayment(db, ACTOR, { chargeId: c.id, amountCents: 1, paidOn: "2027-01-10", method: "efectivo" }).ok, false, "ya pagado");
  assert.equal(cancelCharge(db, ACTOR, c.id, "error").ok, false, "con pagos no se cancela");
  assert.equal(updateCharge(db, ACTOR, c.id, { concept: c.concept, amountCents: 100_000, dueDate: c.due_date }).ok, false, "no menos de lo pagado");
  assert.equal(voidPayment(db, ACTOR, p2.id, "").ok, false, "pide motivo");
  assert.ok(voidPayment(db, ACTOR, p2.id, "Se registró dos veces"));
  assert.equal(getCharge(db, c.id)!.paid_cents, 100_000);
  const log = listAudit(db, { clientId: id }).map((a) => a.summary).join("\n");
  assert.match(log, /Registró un pago de \$1,000\.00/);
  assert.match(log, /Anuló el pago de \$699\.00 .*Se registró dos veces/);
});

test("excedente: bloques de 100 a $100; se sugiere y se cobra el mes siguiente", () => {
  const premium = { conversations: 1000, overage_block: 100, overage_block_cents: 10_000 };
  assert.equal(computeOverage(1000, premium, "2027-01").amountCents, 0);
  assert.deepEqual(
    (({ extra, blocks, amountCents }) => ({ extra, blocks, amountCents }))(computeOverage(1234, premium, "2027-01")),
    { extra: 234, blocks: 3, amountCents: 30_000 }
  );

  const db = freshDb();
  setMxNow("2027-02-01 09:00");
  const id = makeClient(db, { serviceStart: "2027-01-01" }, "activo");
  const bot = createBot(db, ACTOR, id, "WhatsApp principal");
  assert.ok(bot.ok);
  db.prepare("INSERT INTO bot_usage (bot_id, period, conversations, updated_at) VALUES (?, '2027-01', 1101, ?)").run(bot.id, new Date().toISOString());
  assert.equal(overageFor(db, id, "2027-01")!.amountCents, 20_000);
  assert.equal(addOverageCharge(db, ACTOR, id, "2027-02").ok, false, "el mes en curso no se cobra aún");
  const r = addOverageCharge(db, ACTOR, id, "2027-01", "2027-02-01");
  assert.ok(r.ok);
  const ch = getCharge(db, r.id)!;
  assert.equal(ch.amount_cents, 20_000);
  assert.equal(ch.due_date, "2027-02-05");
  assert.match(ch.concept, /101 conversaciones extra \(2 × 100\)/);
  assert.equal(addOverageCharge(db, ACTOR, id, "2027-01", "2027-02-01").ok, false, "no se duplica");
  assert.equal(getPlanByCode(db, "premium")!.conversations, 1000);
});
