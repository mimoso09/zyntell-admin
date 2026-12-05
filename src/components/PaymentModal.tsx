import { Banknote } from "lucide-react";
import { METHOD_LABEL, PAYMENT_METHODS, remaining, type ChargeRow } from "@/lib/billing";
import { centsToInput, fmtMoney } from "@/lib/money";
import { todayMx } from "@/lib/time";
import { ActionForm, Modal, SubmitButton } from "./forms";
import { Field } from "./ui";
import { recordPaymentAction } from "@/app/(panel)/actions";

export function PaymentModal({ charge, withClient = false }: { charge: ChargeRow; withClient?: boolean }) {
  const today = todayMx();
  const left = remaining(charge);
  const c = charge.id;
  return (
    <Modal
      trigger={<><Banknote className="size-4" aria-hidden />Pago</>}
      triggerClassName="boton boton-chico"
      title="Registrar pago"
      description={`${withClient && charge.client_name ? `${charge.client_name} · ` : ""}${charge.concept} · faltan ${fmtMoney(left)}`}
    >
      <ActionForm action={recordPaymentAction.bind(null, charge.id)} closeOnOk className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Monto pagado" htmlFor={`a${c}`}>
            <input id={`a${c}`} name="amount" inputMode="decimal" required defaultValue={centsToInput(left)} className="campo cifras" />
          </Field>
          <Field label="Fecha del pago" htmlFor={`d${c}`}>
            <input id={`d${c}`} name="paid_on" type="date" required defaultValue={today} max={today} className="campo" />
          </Field>
          <Field label="Forma de pago" htmlFor={`m${c}`}>
            <select id={`m${c}`} name="method" className="campo" defaultValue="transferencia">
              {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{METHOD_LABEL[m]}</option>)}
            </select>
          </Field>
          <Field label="Referencia" htmlFor={`r${c}`} help="Folio SPEI, últimos dígitos…">
            <input id={`r${c}`} name="reference" maxLength={120} className="campo" />
          </Field>
        </div>
        <Field label="Comprobante (opcional)" htmlFor={`f${c}`} help="PDF o imagen, hasta 10 MB. Se guarda en los documentos del cliente.">
          <input id={`f${c}`} name="receipt" type="file" accept="application/pdf,image/png,image/jpeg,image/webp" className="campo text-sm file:mr-3 file:rounded-md file:border-0 file:bg-surface-2 file:px-3 file:py-1 file:font-semibold" />
        </Field>
        <Field label="Notas" htmlFor={`n${c}`}>
          <input id={`n${c}`} name="notes" maxLength={500} className="campo" />
        </Field>
        <div className="flex justify-end"><SubmitButton pendingText="Registrando…">Registrar pago</SubmitButton></div>
      </ActionForm>
    </Modal>
  );
}
