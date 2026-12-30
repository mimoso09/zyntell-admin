import type { Metadata } from "next";
import fs from "fs";
import path from "path";
import { Monitor, Moon, Sun } from "lucide-react";
import { dataDir, getDb } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { listPlans } from "@/lib/plans";
import { listPendingInvites, listSessions, listUsers, remainingRecoveryCodes, MIN_PASSWORD } from "@/lib/auth";
import { telegramConfig } from "@/lib/alerts";
import { centsToInput } from "@/lib/money";
import { fmtAgo, fmtInstant, nowMs } from "@/lib/time";
import { requireUser, themePreference } from "@/lib/server/session";
import { ActionForm, Modal, SubmitButton } from "@/components/forms";
import { Badge, Card, Field, PageHeader, Tabs } from "@/components/ui";
import {
  changePasswordAction, closeSessionAction, inviteAction, regenerateCodesAction, resetTotpAction, setThemeAction, setUserDisabledAction,
  updatePlanAction, updateSettingsAction,
} from "../actions";

export const metadata: Metadata = { title: "Ajustes" };

const TABS = ["general", "planes", "seguridad", "usuarios", "sistema"] as const;

function workerState(key: string): string | null {
  const r = getDb().prepare("SELECT value FROM worker_state WHERE key = ?").get(key) as { value: string } | undefined;
  return r?.value ?? null;
}

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { user, tokenHash } = await requireUser();
  const sp = await searchParams;
  const tab = (TABS as readonly string[]).includes(sp.tab ?? "") ? sp.tab! : "general";
  const db = getDb();
  const s = getSettings(db);
  const theme = await themePreference();

  return (
    <>
      <PageHeader title="Ajustes" />
      <Tabs current={tab} tabs={[
        { key: "general", label: "General", href: "/ajustes" },
        { key: "planes", label: "Planes", href: "/ajustes?tab=planes" },
        { key: "seguridad", label: "Mi seguridad", href: "/ajustes?tab=seguridad" },
        { key: "usuarios", label: "Usuarios", href: "/ajustes?tab=usuarios" },
        { key: "sistema", label: "Sistema", href: "/ajustes?tab=sistema" },
      ]} />

      {tab === "general" ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1.5fr_1fr]">
          <Card title="Datos y reglas">
            <ActionForm action={updateSettingsAction} className="space-y-5">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <Field label="Nombre comercial" htmlFor="company_name"><input id="company_name" name="company_name" defaultValue={s.companyName} className="campo" /></Field>
                <Field label="WhatsApp de cobranza" htmlFor="company_whatsapp"><input id="company_whatsapp" name="company_whatsapp" defaultValue={s.companyWhatsapp} className="campo" /></Field>
                <Field label="Correo" htmlFor="company_email"><input id="company_email" name="company_email" type="email" defaultValue={s.companyEmail} className="campo" /></Field>
              </div>
              <Field label="Datos para pagar (van en el «Mensaje de cobro»)" htmlFor="payment_instructions" help="Ej. «Transferencia a BBVA, CLABE 0000…, a nombre de…». Solo datos para recibir pagos.">
                <textarea id="payment_instructions" name="payment_instructions" defaultValue={s.paymentInstructions} maxLength={1000} className="campo" />
              </Field>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
                <Field label="Dólar (MXN)" htmlFor="usd_rate" help="Para gastos en USD."><input id="usd_rate" name="usd_rate" inputMode="decimal" defaultValue={(s.usdMxnRateMilli / 1000).toFixed(2)} className="campo cifras" /></Field>
                <Field label="Bot sin señal (min)" htmlFor="bot_offline_minutes"><input id="bot_offline_minutes" name="bot_offline_minutes" type="number" min={3} max={240} defaultValue={s.botOfflineMinutes} className="campo cifras" /></Field>
                <Field label="Avisar cobro (días antes)" htmlFor="due_soon_days"><input id="due_soon_days" name="due_soon_days" type="number" min={0} max={15} defaultValue={s.dueSoonDays} className="campo cifras" /></Field>
                <Field label="Avisar renovación (días)" htmlFor="renewal_days"><input id="renewal_days" name="renewal_days" type="number" min={1} max={60} defaultValue={s.renewalDays} className="campo cifras" /></Field>
              </div>
              <div className="flex justify-end"><SubmitButton>Guardar ajustes</SubmitButton></div>
            </ActionForm>
          </Card>
          <Card title="Apariencia">
            <p className="mb-3 text-sm text-ink-soft">Modo claro como la landing, o modo oscuro para la noche.</p>
            <div className="grid grid-cols-3 gap-2">
              {([["light", "Claro", Sun], ["dark", "Oscuro", Moon], ["system", "Automático", Monitor]] as const).map(([v, label, Icon]) => (
                <form key={v} action={setThemeAction.bind(null, v)}>
                  <button type="submit" aria-pressed={theme === v} className={`flex w-full flex-col items-center gap-1.5 rounded-lg border px-2 py-3 text-xs font-semibold ${theme === v ? "border-gold bg-gold-soft text-ink" : "border-line text-ink-soft hover:bg-surface-2"}`}>
                    <Icon className="size-5" aria-hidden />{label}
                  </button>
                </form>
              ))}
            </div>
          </Card>
        </div>
      ) : null}

      {tab === "planes" ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {listPlans(db, true).map((p) => (
            <Card key={p.id} title={p.name}>
              <ActionForm action={updatePlanAction.bind(null, p.id)} className="space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Mensualidad" htmlFor={`m${p.id}`}><input id={`m${p.id}`} name="monthly" inputMode="decimal" defaultValue={centsToInput(p.monthly_cents)} className="campo cifras" /></Field>
                  <Field label="Implementación" htmlFor={`i${p.id}`}><input id={`i${p.id}`} name="implementation" inputMode="decimal" defaultValue={centsToInput(p.implementation_cents)} className="campo cifras" /></Field>
                  <Field label="Conversaciones" htmlFor={`c${p.id}`}><input id={`c${p.id}`} name="conversations" type="number" min={0} defaultValue={p.conversations} className="campo cifras" /></Field>
                  <Field label="Ajustes al mes" htmlFor={`a${p.id}`}><input id={`a${p.id}`} name="adjustments" type="number" min={0} defaultValue={p.adjustments} className="campo cifras" /></Field>
                  <Field label="Bloque extra" htmlFor={`b${p.id}`} help="conversaciones"><input id={`b${p.id}`} name="overage_block" type="number" min={1} defaultValue={p.overage_block} className="campo cifras" /></Field>
                  <Field label="Precio del bloque" htmlFor={`o${p.id}`}><input id={`o${p.id}`} name="overage_price" inputMode="decimal" defaultValue={centsToInput(p.overage_block_cents)} className="campo cifras" /></Field>
                </div>
                <div className="flex justify-end"><SubmitButton className="boton-borde">Guardar {p.name}</SubmitButton></div>
              </ActionForm>
            </Card>
          ))}
          <p className="text-sm text-ink-soft lg:col-span-3">Precios sin IVA. Cambiar un plan no cambia la mensualidad de los clientes actuales; cada cliente guarda la suya.</p>
        </div>
      ) : null}

      {tab === "seguridad" ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Card title="Cambiar contraseña">
            <ActionForm action={changePasswordAction} resetOnOk className="space-y-4">
              <Field label="Contraseña actual" htmlFor="current"><input id="current" name="current" type="password" required autoComplete="current-password" className="campo" /></Field>
              <Field label="Nueva" htmlFor="next" help={`Mínimo ${MIN_PASSWORD} caracteres.`}><input id="next" name="next" type="password" required minLength={MIN_PASSWORD} autoComplete="new-password" className="campo" /></Field>
              <Field label="Repite la nueva" htmlFor="next2"><input id="next2" name="next2" type="password" required minLength={MIN_PASSWORD} autoComplete="new-password" className="campo" /></Field>
              <div className="flex justify-end"><SubmitButton>Cambiar contraseña</SubmitButton></div>
            </ActionForm>
          </Card>
          <Card title="Códigos de recuperación">
            <p className="text-sm text-ink-soft">Te quedan <strong className="text-ink">{remainingRecoveryCodes(db, user.id)}</strong> de 10. Si se te acaban o crees que alguien los vio, genera nuevos.</p>
            <ActionForm action={regenerateCodesAction} className="mt-4" reveal={{ kind: "codes" }}>
              <SubmitButton className="boton-borde" confirm="Los códigos anteriores dejarán de servir. ¿Continuar?">Generar códigos nuevos</SubmitButton>
            </ActionForm>
          </Card>
          <Card title="Sesiones abiertas" className="lg:col-span-2" padded={false}>
            <ul className="divide-y divide-line">
              {listSessions(db, user.id).map((ss) => (
                <li key={ss.token_hash} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm">
                  <div className="min-w-0">
                    <div className="truncate font-semibold">{describeAgent(ss.user_agent)} {ss.token_hash === tokenHash ? <Badge tone="ok">Esta sesión</Badge> : null}</div>
                    <div className="text-xs text-ink-soft">IP {ss.ip ?? "—"} · inicio {fmtInstant(ss.created_at)} · uso {fmtAgo(ss.last_seen_at)}</div>
                  </div>
                  {ss.token_hash !== tokenHash ? (
                    <ActionForm action={closeSessionAction.bind(null, ss.token_hash)}><SubmitButton className="boton-borde boton-peligro boton-chico" pendingText="…">Cerrar</SubmitButton></ActionForm>
                  ) : null}
                </li>
              ))}
            </ul>
          </Card>
        </div>
      ) : null}

      {tab === "usuarios" ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1.4fr_1fr]">
          <Card title="Usuarios" padded={false}>
            <ul className="divide-y divide-line">
              {listUsers(db).map((u) => (
                <li key={u.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 font-semibold">
                      {u.name}
                      {u.disabled_at ? <Badge tone="danger">Desactivado</Badge> : u.totp_enabled_at ? <Badge tone="ok">2FA activo</Badge> : <Badge tone="warn">2FA pendiente</Badge>}
                    </div>
                    <div className="text-xs text-ink-soft">{u.email} · último acceso {fmtAgo(u.last_login_at)}</div>
                  </div>
                  {u.id !== user.id ? (
                    <div className="flex gap-1.5">
                      <Modal trigger="Reiniciar 2FA" triggerClassName="boton-borde boton-chico" title={`Reiniciar 2FA de ${u.name}`} description="Úsalo si perdió su teléfono y sus códigos. Al entrar dará de alta su 2FA otra vez.">
                        <ActionForm action={resetTotpAction.bind(null, u.id)} closeOnOk><SubmitButton className="boton-borde boton-peligro">Reiniciar 2FA</SubmitButton></ActionForm>
                      </Modal>
                      <ActionForm action={setUserDisabledAction.bind(null, u.id, !u.disabled_at)}>
                        <SubmitButton className="boton-borde boton-peligro boton-chico" pendingText="…" confirm={u.disabled_at ? undefined : `¿Desactivar a ${u.name}? Se cierran sus sesiones.`}>{u.disabled_at ? "Reactivar" : "Desactivar"}</SubmitButton>
                      </ActionForm>
                    </div>
                  ) : <Badge>Tú</Badge>}
                </li>
              ))}
            </ul>
          </Card>
          <Card title="Invitar">
            <p className="text-sm text-ink-soft">Crea una liga de un solo uso (48 h). Al abrirla, la persona pone su contraseña y activa su 2FA.</p>
            <ActionForm action={inviteAction} resetOnOk className="mt-4 space-y-3" reveal={{ kind: "link" }}>
              <Field label="Correo" htmlFor="inv_email"><input id="inv_email" name="email" type="email" required className="campo" placeholder="cristo@…" /></Field>
              <div className="flex justify-end"><SubmitButton>Crear invitación</SubmitButton></div>
            </ActionForm>
            {listPendingInvites(db).length ? (
              <ul className="mt-5 space-y-1 border-t border-line pt-4 text-xs text-ink-soft">
                {listPendingInvites(db).map((i) => <li key={i.email + i.created_at}>{i.email} · vence {fmtInstant(i.expires_at)}</li>)}
              </ul>
            ) : null}
          </Card>
        </div>
      ) : null}

      {tab === "sistema" ? <SystemStatus /> : null}
    </>
  );
}

function describeAgent(ua: string | null): string {
  if (!ua) return "Navegador desconocido";
  const os = /iPhone|iPad/.test(ua) ? "iPhone/iPad" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "Otro";
  const br = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Navegador";
  return `${br} en ${os}`;
}

function SystemStatus() {
  const tg = telegramConfig();
  const r2 = !!(process.env.R2_ACCOUNT_ID && process.env.R2_ACCESS_KEY_ID && process.env.R2_SECRET_ACCESS_KEY && process.env.R2_BUCKET);
  const beat = workerState("heartbeat");
  const backup = workerState("last_backup");
  const backupError = workerState("last_backup_error");
  let dbSize = 0;
  try { dbSize = fs.statSync(path.join(dataDir(), "zyntell-admin.db")).size; } catch { /* sin archivo aún */ }
  const workerOk = beat ? nowMs() - Date.parse(beat) < 3 * 60_000 : false;
  const rows: { k: string; v: React.ReactNode }[] = [
    { k: "Proceso de tareas", v: workerOk ? <Badge tone="ok" dot>Funcionando · {fmtAgo(beat)}</Badge> : <Badge tone="danger" dot>{beat ? `Sin latido desde ${fmtInstant(beat)}` : "No ha arrancado"}</Badge> },
    { k: "Telegram", v: tg ? <Badge tone="ok">Configurado</Badge> : <Badge tone="warn">Falta TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID</Badge> },
    { k: "Secretaria de Telegram", v: !tg ? "Necesita Telegram" : process.env.ANTHROPIC_API_KEY?.trim() ? <Badge tone="ok">Con IA</Badge> : <Badge tone="warn">Solo comandos: falta ANTHROPIC_API_KEY</Badge> },
    { k: "Documentos y respaldos", v: r2 ? <Badge tone="ok">Cloudflare R2</Badge> : <Badge tone="warn">Disco local (configura R2)</Badge> },
    { k: "Último respaldo", v: backupError ? <span className="text-danger-ink">{backupError}</span> : backup ? fmtInstant(backup) : "Aún no (se hace a las 3:00 a.m.)" },
    { k: "Base de datos", v: `${(dbSize / 1024 / 1024).toFixed(2)} MB` },
    { k: "Llave de cifrado", v: process.env.APP_ENCRYPTION_KEY ? <Badge tone="ok">Configurada</Badge> : <Badge tone="danger">Falta APP_ENCRYPTION_KEY</Badge> },
  ];
  return (
    <Card title="Estado del sistema" className="max-w-2xl">
      <dl className="divide-y divide-line">
        {rows.map((r) => (
          <div key={r.k} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"><dt className="text-ink-soft">{r.k}</dt><dd>{r.v}</dd></div>
        ))}
      </dl>
    </Card>
  );
}
