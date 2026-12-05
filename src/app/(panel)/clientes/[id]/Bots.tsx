import { KeyRound, Plus, Unplug } from "lucide-react";
import type { DB } from "@/lib/db";
import { listBotEvents, listBots } from "@/lib/bots";
import type { ClientWithPlan } from "@/lib/clients";
import { fmtAgo, fmtInstant } from "@/lib/time";
import { ActionForm, Modal, SubmitButton } from "@/components/forms";
import { Card, EmptyState, Field } from "@/components/ui";
import { BotStateBadge } from "@/components/status";
import { createBotAction, revokeBotAction, rotateBotAction } from "../../actions";

const EVENT_LABEL: Record<string, string> = { en_linea: "En línea", sin_senal: "Sin señal", inicio: "Arranque", error: "Error", aviso: "Aviso" };

export function Bots({ db, client }: { db: DB; client: ClientWithPlan }) {
  const bots = listBots(db, { clientId: client.id, includeRevoked: true });
  const publicUrl = (process.env.PUBLIC_URL || "https://admin.zyntell.com.mx").replace(/\/+$/, "");
  return (
    <div className="space-y-6">
      <Card
        title="Bots conectados"
        actions={
          <Modal trigger={<><Plus className="size-4" aria-hidden />Conectar bot</>} triggerClassName="boton boton-chico" title="Conectar bot" description="Se crea una llave para que el bot reporte su señal y sus conteos.">
            <ActionForm action={createBotAction.bind(null, client.id)} className="space-y-4" reveal={{ kind: "token", publicUrl }}>
              <Field label="Nombre" htmlFor="botname">
                <input id="botname" name="name" required maxLength={80} defaultValue="WhatsApp principal" className="campo" />
              </Field>
              <div className="flex justify-end"><SubmitButton pendingText="Creando…">Crear llave</SubmitButton></div>
            </ActionForm>
          </Modal>
        }
        padded={bots.length === 0}
      >
        {bots.length === 0 ? (
          <EmptyState title="Sin bots conectados">El bot manda una señal cada minuto y sus conteos del mes. Si deja de reportar 10 min, te avisamos.</EmptyState>
        ) : (
          <ul className="divide-y divide-line">
            {bots.map((b) => {
              const events = listBotEvents(db, b.id, 8);
              return (
                <li key={b.id} className={`px-5 py-4 ${b.revoked_at ? "opacity-60" : ""}`}>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold">{b.name}</span>
                        <BotStateBadge state={b.online_state} revoked={!!b.revoked_at} />
                      </div>
                      <div className="mt-1 text-xs text-ink-soft">
                        Última señal: {b.last_seen_at ? `${fmtAgo(b.last_seen_at)} (${fmtInstant(b.last_seen_at)})` : "nunca"}
                        {b.last_status ? ` · ${b.last_status}` : ""} · llave <span className="mono">…{b.token_hint}</span>
                      </div>
                    </div>
                    {!b.revoked_at ? (
                      <div className="flex gap-1.5">
                        <Modal trigger={<><KeyRound className="size-4" aria-hidden />Cambiar llave</>} triggerClassName="boton-borde boton-chico" title="Cambiar llave" description="La llave actual deja de servir al instante. Úsalo si se expuso.">
                          <ActionForm action={rotateBotAction.bind(null, b.id)} reveal={{ kind: "token", publicUrl }}>
                            <SubmitButton className="boton-borde boton-peligro" confirm="¿Crear una llave nueva? El bot dejará de reportar hasta que la cambies en EasyPanel.">Crear llave nueva</SubmitButton>
                          </ActionForm>
                        </Modal>
                        <Modal trigger={<Unplug className="size-4" aria-label="Desconectar" />} triggerClassName="boton-borde boton-peligro boton-chico" title="Desconectar bot" description="Sus conteos se conservan; su llave deja de servir.">
                          <ActionForm action={revokeBotAction.bind(null, b.id)} closeOnOk>
                            <SubmitButton className="boton-borde boton-peligro">Desconectar</SubmitButton>
                          </ActionForm>
                        </Modal>
                      </div>
                    ) : null}
                  </div>
                  {events.length ? (
                    <ol className="mt-3 space-y-1 border-l-2 border-line pl-3 text-xs">
                      {events.map((e, i) => (
                        <li key={i} className="flex gap-2">
                          <span className="cifras shrink-0 text-ink-faint">{fmtInstant(e.at)}</span>
                          <span className={e.kind === "sin_senal" || e.kind === "error" ? "font-semibold text-danger-ink" : e.kind === "en_linea" ? "text-ok-ink" : "text-ink-soft"}>
                            {EVENT_LABEL[e.kind] ?? e.kind}{e.detail ? ` · ${e.detail}` : ""}
                          </span>
                        </li>
                      ))}
                    </ol>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
