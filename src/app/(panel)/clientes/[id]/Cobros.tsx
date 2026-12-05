import { Ban, Pencil, Plus } from "lucide-react";
import type { DB } from "@/lib/db";
import {
  chargeStatus, daysOverdue, KIND_LABEL, listCharges, listPayments, METHOD_LABEL, overageFor, remaining,
} from "@/lib/billing";
import type { ClientWithPlan } from "@/lib/clients";
import { getSettings } from "@/lib/settings";
import { centsToInput, fmtMoney } from "@/lib/money";
import { addMonthsToPeriod, currentPeriod, fmtDateShort, fmtPeriod, todayMx } from "@/lib/time";
import { ActionForm, Modal, SubmitButton } from "@/components/forms";
import { Card, EmptyState, Field } from "@/components/ui";
import { ChargeStatusBadge } from "@/components/status";
import { PaymentModal } from "@/components/PaymentModal";
import {
  addChargeAction, addOverageAction, cancelChargeAction, updateChargeAction, voidPaymentAction,
} from "../../actions";

export function Cobros({ db, client }: { db: DB; client: ClientWithPlan }) {
  const today = todayMx();
  const s = getSettings(db);
  const charges = listCharges(db, { clientId: client.id });
  const payments = listPayments(db, { clientId: client.id, includeVoided: true });
  const prev = addMonthsToPeriod(currentPeriod(), -1);
  const ov = overageFor(db, client.id, prev);
  const overageCharged = charges.some((c) => c.kind === "excedente" && c.period === prev && !c.cancelled_at);

  return (
    <div className="space-y-6">
      {ov && ov.amountCents > 0 && !overageCharged ? (
        <div className="tarjeta flex flex-col gap-3 border-gold/60 bg-gold-soft p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="text-sm">
            <div className="font-bold text-gold-ink">Excedente de {fmtPeriod(prev)}: {fmtMoney(ov.amountCents)}</div>
            <div className="text-ink-soft">
              {ov.conversations.toLocaleString("es-MX")} conversaciones de {ov.included.toLocaleString("es-MX")} incluidas → {ov.extra.toLocaleString("es-MX")} extra ({ov.blocks} × {ov.blockSize}).
            </div>
          </div>
          <ActionForm action={addOverageAction.bind(null, client.id, prev)}>
            <SubmitButton className="boton boton-oro" pendingText="Agregando…">Agregar al próximo cobro</SubmitButton>
          </ActionForm>
        </div>
      ) : null}

      <Card
        title="Cobros"
        padded={false}
        actions={
          <Modal trigger={<><Plus className="size-4" aria-hidden />Agregar cobro</>} triggerClassName="boton boton-chico" title="Agregar cobro" description="Implementación, ajuste extra u otro concepto. Las mensualidades se generan solas.">
            <ActionForm action={addChargeAction.bind(null, client.id)} closeOnOk resetOnOk className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Tipo" htmlFor="kind">
                  <select id="kind" name="kind" className="campo" defaultValue="otro">
                    <option value="implementacion">Implementación</option>
                    <option value="otro">Otro</option>
                    <option value="mensualidad">Mensualidad (manual)</option>
                  </select>
                </Field>
                <Field label="Monto (MXN)" htmlFor="amount">
                  <input id="amount" name="amount" inputMode="decimal" required className="campo cifras" placeholder="0.00" />
                </Field>
              </div>
              <Field label="Concepto" htmlFor="concept">
                <input id="concept" name="concept" required maxLength={160} className="campo" placeholder="Ajuste extra: nuevo servicio en el menú" />
              </Field>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Vence" htmlFor="due_date" help="Déjalo vacío si no tiene fecha.">
                  <input id="due_date" name="due_date" type="date" className="campo" />
                </Field>
                <Field label="Si no tiene fecha" htmlFor="due_note">
                  <input id="due_note" name="due_note" maxLength={80} className="campo" placeholder="Al entregar" />
                </Field>
              </div>
              <div className="flex justify-end"><SubmitButton>Agregar</SubmitButton></div>
            </ActionForm>
          </Modal>
        }
      >
        {charges.length === 0 ? (
          <EmptyState title="Sin cobros todavía">Las mensualidades aparecen solas cuando el cliente está activo.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="tabla">
              <thead><tr><th>Concepto</th><th>Vence</th><th className="num">Monto</th><th className="num">Pagado</th><th>Estado</th><th className="text-right">Acciones</th></tr></thead>
              <tbody>
                {charges.map((c) => {
                  const st = chargeStatus(c, today, s.dueSoonDays);
                  const left = remaining(c);
                  return (
                    <tr key={c.id} className={c.cancelled_at ? "opacity-55" : ""}>
                      <td className="min-w-52">
                        <div className={`font-semibold ${c.cancelled_at ? "line-through" : ""}`}>{c.concept}</div>
                        <div className="text-xs text-ink-soft">{KIND_LABEL[c.kind]}{c.auto ? " · automática" : ""}{c.cancel_reason ? ` · cancelado: ${c.cancel_reason}` : ""}</div>
                      </td>
                      <td className="whitespace-nowrap">{c.due_date ? fmtDateShort(c.due_date) : <span className="text-ink-soft">{c.due_note ?? "Sin fecha"}</span>}</td>
                      <td className="num font-semibold">{fmtMoney(c.amount_cents)}</td>
                      <td className="num text-ink-soft">{c.paid_cents ? fmtMoney(c.paid_cents) : "—"}</td>
                      <td><ChargeStatusBadge status={st} daysLate={daysOverdue(c, today)} /></td>
                      <td>
                        <div className="flex justify-end gap-1.5">
                          {!c.cancelled_at && left > 0 ? <PaymentModal charge={c} /> : null}
                          {!c.cancelled_at ? (
                            <Modal trigger={<Pencil className="size-4" aria-label="Editar" />} triggerClassName="boton-borde boton-chico" title="Editar cobro">
                              <ActionForm action={updateChargeAction.bind(null, c.id)} closeOnOk className="space-y-4">
                                <Field label="Concepto" htmlFor={`c${c.id}`}>
                                  <input id={`c${c.id}`} name="concept" required maxLength={160} defaultValue={c.concept} className="campo" />
                                </Field>
                                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                                  <Field label="Monto" htmlFor={`ea${c.id}`}>
                                    <input id={`ea${c.id}`} name="amount" inputMode="decimal" required defaultValue={centsToInput(c.amount_cents)} className="campo cifras" />
                                  </Field>
                                  <Field label="Vence" htmlFor={`ed${c.id}`}>
                                    <input id={`ed${c.id}`} name="due_date" type="date" defaultValue={c.due_date ?? ""} className="campo" />
                                  </Field>
                                  <Field label="Si no tiene fecha" htmlFor={`en${c.id}`}>
                                    <input id={`en${c.id}`} name="due_note" maxLength={80} defaultValue={c.due_note ?? ""} className="campo" />
                                  </Field>
                                </div>
                                <div className="flex justify-end"><SubmitButton>Guardar</SubmitButton></div>
                              </ActionForm>
                            </Modal>
                          ) : null}
                          {!c.cancelled_at && c.paid_cents === 0 ? (
                            <Modal trigger={<Ban className="size-4" aria-label="Cancelar cobro" />} triggerClassName="boton-borde boton-peligro boton-chico" title="Cancelar cobro" description={`${c.concept} · ${fmtMoney(c.amount_cents)}`}>
                              <ActionForm action={cancelChargeAction.bind(null, c.id)} closeOnOk className="space-y-4">
                                <Field label="Motivo" htmlFor={`x${c.id}`} help="Queda en la bitácora.">
                                  <input id={`x${c.id}`} name="reason" required minLength={3} maxLength={300} className="campo" />
                                </Field>
                                <div className="flex justify-end"><SubmitButton className="boton-borde boton-peligro">Cancelar cobro</SubmitButton></div>
                              </ActionForm>
                            </Modal>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Pagos recibidos" padded={false}>
        {payments.length === 0 ? (
          <EmptyState title="Sin pagos registrados" />
        ) : (
          <div className="overflow-x-auto">
            <table className="tabla">
              <thead><tr><th>Fecha</th><th>Concepto</th><th>Forma</th><th className="num">Monto</th><th>Registró</th><th /></tr></thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p.id} className={p.voided_at ? "opacity-55" : ""}>
                    <td className="whitespace-nowrap">{fmtDateShort(p.paid_on)}</td>
                    <td className="min-w-48">
                      <div className={p.voided_at ? "line-through" : ""}>{p.charge_concept ?? "—"}</div>
                      {p.reference || p.notes ? <div className="text-xs text-ink-soft">{[p.reference, p.notes].filter(Boolean).join(" · ")}</div> : null}
                      {p.void_reason ? <div className="text-xs text-danger-ink">Anulado: {p.void_reason}</div> : null}
                    </td>
                    <td>{METHOD_LABEL[p.method] ?? p.method}</td>
                    <td className="num font-semibold">{fmtMoney(p.amount_cents)}</td>
                    <td className="text-ink-soft">{p.created_by_name ?? "Sistema"}</td>
                    <td className="text-right">
                      {!p.voided_at ? (
                        <Modal trigger="Anular" triggerClassName="boton-borde boton-peligro boton-chico" title="Anular pago" description={`${fmtMoney(p.amount_cents)} del ${fmtDateShort(p.paid_on)}. El cobro vuelve a quedar pendiente.`}>
                          <ActionForm action={voidPaymentAction.bind(null, p.id)} closeOnOk className="space-y-4">
                            <Field label="Motivo" htmlFor={`v${p.id}`}>
                              <input id={`v${p.id}`} name="reason" required minLength={3} maxLength={300} className="campo" placeholder="Se registró dos veces, rebotó…" />
                            </Field>
                            <div className="flex justify-end"><SubmitButton className="boton-borde boton-peligro">Anular pago</SubmitButton></div>
                          </ActionForm>
                        </Modal>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
