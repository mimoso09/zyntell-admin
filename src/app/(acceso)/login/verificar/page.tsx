import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { currentSession, passwordStageSession } from "@/lib/server/session";
import { ActionForm, SubmitButton } from "@/components/forms";
import { restartLoginAction, verifyAction } from "../../actions";

export const metadata: Metadata = { title: "Verificación" };

export default async function VerifyPage({ searchParams }: { searchParams: Promise<{ siguiente?: string }> }) {
  if (await currentSession()) redirect("/");
  const info = await passwordStageSession();
  if (!info) redirect("/login");
  if (!info.user.totp_enabled_at) redirect("/login/activar");
  const { siguiente } = await searchParams;
  return (
    <div>
      <h1 className="tecnica text-xl font-extrabold">Código de verificación</h1>
      <p className="mt-1 text-sm text-ink-soft">
        Hola, {info.user.name.split(" ")[0]}. Escribe el código de 6 dígitos de tu app de autenticación.
      </p>
      <ActionForm action={verifyAction} className="mt-5 space-y-4">
        <input type="hidden" name="siguiente" value={siguiente ?? ""} />
        <div>
          <label htmlFor="code" className="etiqueta">Código</label>
          <input
            id="code" name="code" required autoFocus autoComplete="one-time-code" inputMode="numeric"
            maxLength={11} placeholder="123 456" className="campo mono cifras text-center text-xl tracking-[0.3em]"
          />
          <p className="ayuda">¿Perdiste tu teléfono? Escribe uno de tus códigos de recuperación (formato abcde-12345).</p>
        </div>
        <SubmitButton className="boton w-full" pendingText="Verificando…">Entrar</SubmitButton>
      </ActionForm>
      <form action={restartLoginAction} className="mt-3 text-center">
        <button type="submit" className="text-sm font-semibold text-ink-soft hover:text-brand-ink">Usar otra cuenta</button>
      </form>
    </div>
  );
}
