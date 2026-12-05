import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { countUsers } from "@/lib/auth";
import { currentSession } from "@/lib/server/session";
import { ActionForm, SubmitButton } from "@/components/forms";
import { loginAction } from "../actions";

export const metadata: Metadata = { title: "Iniciar sesión" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ siguiente?: string }> }) {
  if (await currentSession()) redirect("/");
  const { siguiente } = await searchParams;
  if (countUsers(getDb()) === 0) {
    return (
      <div>
        <h1 className="tecnica text-xl font-extrabold">Bienvenido</h1>
        <p className="mt-2 text-sm text-ink-soft">El panel todavía no tiene usuarios. Crea la primera cuenta con la llave de instalación.</p>
        <Link href="/setup" className="boton mt-5 w-full">Crear la primera cuenta</Link>
      </div>
    );
  }
  return (
    <div>
      <h1 className="tecnica text-xl font-extrabold">Iniciar sesión</h1>
      <p className="mt-1 text-sm text-ink-soft">Después te pediremos el código de tu app de autenticación.</p>
      <ActionForm action={loginAction} className="mt-5 space-y-4">
        <input type="hidden" name="siguiente" value={siguiente ?? ""} />
        <div>
          <label htmlFor="email" className="etiqueta">Correo</label>
          <input id="email" name="email" type="email" autoComplete="username" required className="campo" autoFocus />
        </div>
        <div>
          <label htmlFor="password" className="etiqueta">Contraseña</label>
          <input id="password" name="password" type="password" autoComplete="current-password" required className="campo" />
        </div>
        <SubmitButton className="boton w-full" pendingText="Revisando…">Continuar</SubmitButton>
      </ActionForm>
    </div>
  );
}
