import type { Metadata } from "next";
import Link from "next/link";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { getDb } from "@/lib/db";
import { CATEGORY_LABEL, listExpenses, listRecurring, monthlyFixedCost, type ExpenseCategory } from "@/lib/expenses";
import { listClients } from "@/lib/clients";
import { getSettings } from "@/lib/settings";
import { fmtMoney, fmtMoneyShort } from "@/lib/money";
import { addMonthsToPeriod, currentPeriod, daysBetween, daysInPeriod, fmtDateShort, fmtPeriod, isPeriod, todayMx } from "@/lib/time";
import { requireUser } from "@/lib/server/session";
import { ActionForm, Modal, SubmitButton } from "@/components/forms";
import { Badge, Card, EmptyState, PageHeader, Stat, Tabs } from "@/components/ui";
import { ExpenseFields } from "@/components/ExpenseFields";
import { addExpenseAction, addRecurringAction, deleteExpenseAction, updateExpenseAction, updateRecurringAction } from "../actions";

export const metadata: Metadata = { title: "Gastos" };

export default async function ExpensesPage({ searchParams }: { searchParams: Promise<{ tab?: string; mes?: string }> }) {
  await requireUser();
  const sp = await searchParams;
  const tab = sp.tab === "fijos" ? "fijos" : "gastos";
  const db = getDb();
  const today = todayMx();
  const clients = listClients(db, { includeEnded: true }).map((c) => ({ id: c.id, name: c.name }));
  const rate = getSettings(db).usdMxnRateMilli / 1000;
  const month = sp.mes && isPeriod(sp.mes) ? sp.mes : currentPeriod();
  const expenses = listExpenses(db, { from: `${month}-01`, to: `${month}-${daysInPeriod(month)}` });
  const total = expenses.reduce((t, e) => t + e.mxn_cents, 0);
  const general = expenses.filter((e) => !e.client_id).reduce((t, e) => t + e.mxn_cents, 0);
  const byCat = new Map<string, number>();
  for (const e of expenses) byCat.set(e.category, (byCat.get(e.category) ?? 0) + e.mxn_cents);
  const recurring = listRecurring(db, true);

  return (
    <>
      <PageHeader
        title="Gastos"
        subtitle={`Generales y por cliente. Dólares a $${rate.toFixed(2)} (cámbialo en Ajustes).`}
        actions={
          tab === "gastos" ? (
            <Modal trigger={<><Plus className="size-4" aria-hidden />Registrar gasto</>} title="Registrar gasto">
              <ActionForm action={addExpenseAction} closeOnOk resetOnOk>
                <ExpenseFields clients={clients} prefix="new" />
                <div className="mt-5 flex justify-end"><SubmitButton>Guardar gasto</SubmitButton></div>
              </ActionForm>
            </Modal>
          ) : (
            <Modal trigger={<><Plus className="size-4" aria-hidden />Nuevo gasto fijo</>} title="Nuevo gasto fijo" description="Servidor, licencias, dominio… se registran solos cada mes o año.">
              <ActionForm action={addRecurringAction} closeOnOk resetOnOk>
                <ExpenseFields clients={clients} prefix="newr" recurring />
                <div className="mt-5 flex justify-end"><SubmitButton>Guardar</SubmitButton></div>
              </ActionForm>
            </Modal>
          )
        }
      />
      <Tabs current={tab} tabs={[{ key: "gastos", label: "Gastos", href: "/gastos" }, { key: "fijos", label: "Gastos fijos", href: "/gastos?tab=fijos" }]} />

      {tab === "gastos" ? (
        <>
          <div className="mb-4 flex items-center gap-2">
            <Link href={`/gastos?mes=${addMonthsToPeriod(month, -1)}`} className="boton-borde boton-chico" aria-label="Mes anterior">←</Link>
            <span className="tecnica min-w-40 text-center font-bold capitalize">{fmtPeriod(month)}</span>
            <Link href={`/gastos?mes=${addMonthsToPeriod(month, 1)}`} className="boton-borde boton-chico" aria-label="Mes siguiente">→</Link>
          </div>
          <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Total del mes" value={fmtMoneyShort(total)} tone="gold" />
            <Stat label="Generales" value={fmtMoneyShort(general)} tone="neutral" />
            <Stat label="De clientes" value={fmtMoneyShort(total - general)} tone="brand" />
            <Stat label="Fijos al mes (aprox.)" value={fmtMoneyShort(monthlyFixedCost(db))} tone="neutral" hint="Anuales ÷ 12" href="/gastos?tab=fijos" />
          </div>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_18rem]">
            <Card padded={expenses.length === 0}>
              {expenses.length === 0 ? <EmptyState title="Sin gastos en este mes" /> : (
                <div className="overflow-x-auto">
                  <table className="tabla">
                    <thead><tr><th>Fecha</th><th>Concepto</th><th>Cliente</th><th className="num">Monto</th><th /></tr></thead>
                    <tbody>
                      {expenses.map((e) => (
                        <tr key={e.id}>
                          <td className="whitespace-nowrap">{fmtDateShort(e.spent_on)}</td>
                          <td className="min-w-48">
                            <div className="font-semibold">{e.concept}</div>
                            <div className="text-xs text-ink-soft">{CATEGORY_LABEL[e.category as ExpenseCategory] ?? e.category}{e.recurring_id ? " · fijo" : ""}{e.notes ? ` · ${e.notes}` : ""}</div>
                          </td>
                          <td>{e.client_name ? <Link href={`/clientes/${e.client_id}`} className="enlace">{e.client_name}</Link> : <span className="text-ink-soft">General</span>}</td>
                          <td className="num">
                            <div className="font-semibold">{fmtMoney(e.mxn_cents)}</div>
                            {e.currency === "USD" ? <div className="text-xs text-ink-soft">{fmtMoney(e.amount_cents, "USD")}</div> : null}
                          </td>
                          <td>
                            <div className="flex justify-end gap-1.5">
                              <Modal trigger={<Pencil className="size-4" aria-label="Editar" />} triggerClassName="boton-borde boton-chico" title="Editar gasto">
                                <ActionForm action={updateExpenseAction.bind(null, e.id)} closeOnOk>
                                  <ExpenseFields clients={clients} e={e} prefix={`e${e.id}`} />
                                  <div className="mt-5 flex justify-end"><SubmitButton>Guardar</SubmitButton></div>
                                </ActionForm>
                              </Modal>
                              <ActionForm action={deleteExpenseAction.bind(null, e.id)}>
                                <SubmitButton className="boton-borde boton-peligro boton-chico" pendingText="…" confirm={`¿Borrar el gasto «${e.concept}»?`}><Trash2 className="size-4" aria-label="Borrar" /></SubmitButton>
                              </ActionForm>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
            <Card title="Por categoría">
              {byCat.size === 0 ? <p className="text-sm text-ink-soft">—</p> : (
                <ul className="space-y-3">
                  {[...byCat.entries()].sort((a, b) => b[1] - a[1]).map(([cat, v]) => (
                    <li key={cat}>
                      <div className="flex justify-between gap-2 text-sm"><span className="text-ink-soft">{CATEGORY_LABEL[cat as ExpenseCategory] ?? cat}</span><span className="cifras font-semibold">{fmtMoneyShort(v)}</span></div>
                      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-3"><div className="h-full rounded-full bg-[var(--chart-2)]" style={{ width: `${total ? (v / total) * 100 : 0}%` }} /></div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </>
      ) : (
        <Card padded={recurring.length === 0}>
          {recurring.length === 0 ? <EmptyState title="Sin gastos fijos" /> : (
            <div className="overflow-x-auto">
              <table className="tabla">
                <thead><tr><th>Concepto</th><th>Cada</th><th className="num">Monto</th><th>Próximo cargo</th><th>Cliente</th><th /></tr></thead>
                <tbody>
                  {recurring.map((r) => {
                    const d = daysBetween(today, r.next_date);
                    return (
                      <tr key={r.id} className={r.active ? "" : "opacity-55"}>
                        <td className="min-w-52">
                          <div className="font-semibold">{r.concept}</div>
                          <div className="text-xs text-ink-soft">{CATEGORY_LABEL[r.category as ExpenseCategory] ?? r.category}{r.notes ? ` · ${r.notes}` : ""}</div>
                        </td>
                        <td>{r.every === "anual" ? "Año" : "Mes"}</td>
                        <td className="num font-semibold">{fmtMoney(r.amount_cents, r.currency)}</td>
                        <td className="whitespace-nowrap">
                          {fmtDateShort(r.next_date)}{" "}
                          {!r.active ? <Badge>Pausado</Badge> : r.every === "anual" && d <= 30 ? <Badge tone={d <= 3 ? "danger" : "gold"}>en {d} días</Badge> : null}
                        </td>
                        <td>{r.client_name ?? <span className="text-ink-soft">General</span>}</td>
                        <td className="text-right">
                          <Modal trigger={<Pencil className="size-4" aria-label="Editar" />} triggerClassName="boton-borde boton-chico" title="Editar gasto fijo">
                            <ActionForm action={updateRecurringAction.bind(null, r.id)} closeOnOk>
                              <ExpenseFields clients={clients} e={r} prefix={`r${r.id}`} recurring />
                              <label className="mt-4 flex items-center gap-2 text-sm font-semibold">
                                <input type="checkbox" name="active" defaultChecked={!!r.active} className="size-4 accent-[var(--brand)]" /> Activo (desmárcalo para pausarlo)
                              </label>
                              <div className="mt-5 flex justify-end"><SubmitButton>Guardar</SubmitButton></div>
                            </ActionForm>
                          </Modal>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </>
  );
}
