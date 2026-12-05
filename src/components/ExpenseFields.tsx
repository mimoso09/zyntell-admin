import { CATEGORY_LABEL, EXPENSE_CATEGORIES, type Expense, type RecurringExpense } from "@/lib/expenses";
import { centsToInput } from "@/lib/money";
import { todayMx } from "@/lib/time";
import { Field } from "./ui";

export function ExpenseFields({ clients, e, recurring = false, prefix }: {
  clients: { id: number; name: string }[];
  e?: Partial<Expense> | Partial<RecurringExpense>;
  recurring?: boolean;
  prefix: string;
}) {
  const id = (k: string) => `${prefix}-${k}`;
  return (
    <div className="space-y-4">
      <Field label="Concepto" htmlFor={id("concept")}>
        <input id={id("concept")} name="concept" required maxLength={160} defaultValue={e?.concept ?? ""} className="campo" placeholder={recurring ? "Servidor VPS (Hostinger)" : "Créditos de IA de diciembre"} />
      </Field>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field label="Monto" htmlFor={id("amount")}>
          <input id={id("amount")} name="amount" inputMode="decimal" required defaultValue={centsToInput(e?.amount_cents)} className="campo cifras" placeholder="0.00" />
        </Field>
        <Field label="Moneda" htmlFor={id("currency")} help="Los dólares se convierten con el tipo de cambio de Ajustes.">
          <select id={id("currency")} name="currency" defaultValue={e?.currency ?? "MXN"} className="campo">
            <option value="MXN">MXN</option><option value="USD">USD</option>
          </select>
        </Field>
        {recurring ? (
          <Field label="Cada" htmlFor={id("every")}>
            <select id={id("every")} name="every" defaultValue={(e as Partial<RecurringExpense>)?.every ?? "mensual"} className="campo">
              <option value="mensual">Mes</option><option value="anual">Año</option>
            </select>
          </Field>
        ) : (
          <Field label="Fecha" htmlFor={id("spent_on")}>
            <input id={id("spent_on")} name="spent_on" type="date" required max={todayMx()} defaultValue={(e as Partial<Expense>)?.spent_on ?? todayMx()} className="campo" />
          </Field>
        )}
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Categoría" htmlFor={id("category")}>
          <select id={id("category")} name="category" defaultValue={e?.category ?? "infraestructura"} className="campo">
            {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
          </select>
        </Field>
        <Field label="¿De qué cliente?" htmlFor={id("client_id")} help="Vacío = gasto general de Zyntell.">
          <select id={id("client_id")} name="client_id" defaultValue={e?.client_id ?? ""} className="campo">
            <option value="">General (Zyntell)</option>
            {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
      </div>
      {recurring ? (
        <Field label="Próximo cargo" htmlFor={id("next_date")} help="Ese día se registra el gasto solo y se mueve al siguiente mes/año.">
          <input id={id("next_date")} name="next_date" type="date" required defaultValue={(e as Partial<RecurringExpense>)?.next_date ?? todayMx()} className="campo" />
        </Field>
      ) : null}
      <Field label="Notas" htmlFor={id("notes")}>
        <input id={id("notes")} name="notes" maxLength={500} defaultValue={e?.notes ?? ""} className="campo" />
      </Field>
    </div>
  );
}
