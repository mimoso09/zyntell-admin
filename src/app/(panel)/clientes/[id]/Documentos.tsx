import { Archive, Download, Upload } from "lucide-react";
import type { DB } from "@/lib/db";
import { DOC_KIND_LABEL, DOC_KINDS, listDocuments } from "@/lib/documents";
import type { ClientWithPlan } from "@/lib/clients";
import { fmtInstant } from "@/lib/time";
import { ActionForm, Modal, SubmitButton } from "@/components/forms";
import { Badge, Card, EmptyState, Field } from "@/components/ui";
import { archiveDocumentAction, uploadDocumentAction } from "../../actions";

const kb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export function Documentos({ db, client }: { db: DB; client: ClientWithPlan }) {
  const docs = listDocuments(db, client.id);
  return (
    <Card
      title="Documentos"
      padded={docs.length === 0}
      actions={
        <Modal trigger={<><Upload className="size-4" aria-hidden />Subir documento</>} triggerClassName="boton boton-chico" title="Subir documento" description="Contrato, cotización o comprobante. PDF, imagen, Word o Excel; hasta 10 MB.">
          <ActionForm action={uploadDocumentAction.bind(null, client.id)} closeOnOk resetOnOk className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Tipo" htmlFor="dkind">
                <select id="dkind" name="kind" className="campo" defaultValue="contrato">
                  {DOC_KINDS.map((k) => <option key={k} value={k}>{DOC_KIND_LABEL[k]}</option>)}
                </select>
              </Field>
              <Field label="Título" htmlFor="dtitle" help="Opcional; si no, el nombre del archivo.">
                <input id="dtitle" name="title" maxLength={120} className="campo" placeholder="Contrato firmado" />
              </Field>
            </div>
            <Field label="Archivo" htmlFor="dfile">
              <input id="dfile" name="file" type="file" required accept=".pdf,.png,.jpg,.jpeg,.webp,.docx,.xlsx" className="campo text-sm file:mr-3 file:rounded-md file:border-0 file:bg-surface-2 file:px-3 file:py-1 file:font-semibold" />
            </Field>
            <div className="flex justify-end"><SubmitButton pendingText="Subiendo…">Subir</SubmitButton></div>
          </ActionForm>
        </Modal>
      }
    >
      {docs.length === 0 ? (
        <EmptyState title="Sin documentos">Sube el contrato firmado y la cotización para tenerlos a la mano.</EmptyState>
      ) : (
        <ul className="divide-y divide-line">
          {docs.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{d.title}</span>
                  <Badge tone={d.kind === "contrato" ? "brand" : d.kind === "comprobante" ? "ok" : "neutral"}>{DOC_KIND_LABEL[d.kind]}</Badge>
                </div>
                <div className="mt-0.5 text-xs text-ink-soft">{d.filename} · {kb(d.size_bytes)} · {fmtInstant(d.uploaded_at)}{d.uploaded_by_name ? ` · ${d.uploaded_by_name}` : ""}</div>
              </div>
              <div className="flex gap-1.5">
                <a href={`/api/documentos/${d.id}`} target="_blank" rel="noopener" className="boton-borde boton-chico"><Download className="size-4" aria-hidden />Abrir</a>
                <Modal trigger={<Archive className="size-4" aria-label="Archivar" />} triggerClassName="boton-borde boton-chico" title="Archivar documento" description="Deja de aparecer aquí; el archivo se conserva por seguridad.">
                  <ActionForm action={archiveDocumentAction.bind(null, d.id)} closeOnOk>
                    <SubmitButton className="boton-borde boton-peligro">Archivar</SubmitButton>
                  </ActionForm>
                </Modal>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
