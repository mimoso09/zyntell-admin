import { Badge, type Tone } from "./ui";
import { CLIENT_STATUS_LABEL, type ClientStatus } from "@/lib/clients";
import { STATUS_LABEL, type ChargeStatus } from "@/lib/billing";
import { PROSPECT_STATUS_LABEL, type ProspectStatus } from "@/lib/prospects";
import type { Bot } from "@/lib/bots";

const CLIENT_TONE: Record<ClientStatus, Tone> = { activo: "ok", implementacion: "brand", suspendido: "danger", baja: "neutral" };
export function ClientStatusBadge({ status }: { status: ClientStatus }) {
  return <Badge tone={CLIENT_TONE[status]} dot>{CLIENT_STATUS_LABEL[status]}</Badge>;
}

const CHARGE_TONE: Record<ChargeStatus, Tone> = { pagado: "ok", sin_costo: "neutral", cancelado: "neutral", vencido: "danger", por_vencer: "warn", pendiente: "brand" };
export function ChargeStatusBadge({ status, daysLate }: { status: ChargeStatus; daysLate?: number }) {
  return <Badge tone={CHARGE_TONE[status]}>{status === "vencido" && daysLate ? `Vencido · ${daysLate} d` : STATUS_LABEL[status]}</Badge>;
}

const PROSPECT_TONE: Record<ProspectStatus, Tone> = { cotizado: "gold", ganado: "ok", perdido: "neutral" };
export function ProspectStatusBadge({ status }: { status: ProspectStatus }) {
  return <Badge tone={PROSPECT_TONE[status]}>{PROSPECT_STATUS_LABEL[status]}</Badge>;
}

export function BotStateBadge({ state, revoked }: { state: Bot["online_state"]; revoked?: boolean }) {
  if (revoked) return <Badge tone="neutral">Desconectado</Badge>;
  if (state === "en_linea") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-ok/35 bg-ok-soft px-2 py-0.5 text-xs font-semibold text-ok-ink">
        <span className="latido size-1.5 rounded-full bg-ok" aria-hidden />En línea
      </span>
    );
  }
  if (state === "sin_senal") return <Badge tone="danger" dot>Sin señal</Badge>;
  return <Badge tone="neutral">Esperando primera señal</Badge>;
}
