import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/lib/db";
import { findInvite, MIN_PASSWORD } from "@/lib/auth";
import { ActionForm, SubmitButton } from "@/components/forms";
import { acceptInviteAction } from "../../actions";

export const metadata: Metadata = { title: "Invitación" };

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const inv = findInvite(getDb(), token);
  if (!inv) {
    return (
      <div>
        <h1 className="tecnica text-xl font-extrabold">Invitación no válida</h1>
        <p className="mt-2 text-sm text-ink-soft">Ya se usó o caducó (duran 48 horas). Pide una nueva.</p>
        <Link href="/login" className="boton-borde mt-5 w-full">Ir a iniciar sesión</Link>
      </div>
    );
  }
  return (
    <div>
      <h1 className="tecnica text-xl font-extrabold">Crea tu cuenta</h1>
      <p className="mt-1 text-sm text-ink-soft">Te invitaron con <strong className="text-ink">{inv.email}</strong>.</p>
      <ActionForm action={acceptInviteAction.bind(null, token)} className="mt-5 space-y-4">
        <div>
          <label htmlFor="name" className="etiqueta">Tu nombre</label>
          <input id="name" name="name" required autoComplete="name" className="campo" />
        </div>
        <div>
          <label htmlFor="password" className="etiqueta">Contraseña</label>
          <input id="password" name="password" type="password" required minLength={MIN_PASSWORD} autoComplete="new-password" className="campo" />
          <p className="ayuda">Mínimo {MIN_PASSWORD} caracteres.</p>
        </div>
        <div>
          <label htmlFor="password2" className="etiqueta">Repite la contraseña</label>
          <input id="password2" name="password2" type="password" required minLength={MIN_PASSWORD} autoComplete="new-password" className="campo" />
        </div>
        <SubmitButton className="boton w-full" pendingText="Creando…">Crear cuenta y activar 2FA</SubmitButton>
      </ActionForm>
    </div>
  );
}
