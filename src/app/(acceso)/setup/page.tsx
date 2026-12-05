import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { countUsers, MIN_PASSWORD } from "@/lib/auth";
import { ActionForm, SubmitButton } from "@/components/forms";
import { setupAction } from "../actions";

export const metadata: Metadata = { title: "Primera cuenta" };

export default function SetupPage() {
  if (countUsers(getDb()) > 0) redirect("/login");
  const configured = (process.env.ADMIN_SETUP_TOKEN ?? "").length >= 24;
  return (
    <div>
      <h1 className="tecnica text-xl font-extrabold">Primera cuenta</h1>
      <p className="mt-1 text-sm text-ink-soft">Solo se hace una vez. Después, desde Ajustes invitas a Cristo.</p>
      {!configured ? (
        <p className="mt-4 rounded-lg border border-warn/40 bg-warn-soft px-3 py-2 text-sm text-warn-ink">
          Falta la variable <code className="mono">ADMIN_SETUP_TOKEN</code> (24 caracteres o más) en EasyPanel.
        </p>
      ) : null}
      <ActionForm action={setupAction} className="mt-5 space-y-4">
        <div>
          <label htmlFor="setup_token" className="etiqueta">Llave de instalación</label>
          <input id="setup_token" name="setup_token" type="password" required autoComplete="off" className="campo" />
          <p className="ayuda">La que pusiste en <span className="mono">ADMIN_SETUP_TOKEN</span>.</p>
        </div>
        <div>
          <label htmlFor="name" className="etiqueta">Tu nombre</label>
          <input id="name" name="name" required autoComplete="name" className="campo" />
        </div>
        <div>
          <label htmlFor="email" className="etiqueta">Correo</label>
          <input id="email" name="email" type="email" required autoComplete="username" className="campo" />
        </div>
        <div>
          <label htmlFor="password" className="etiqueta">Contraseña</label>
          <input id="password" name="password" type="password" required minLength={MIN_PASSWORD} autoComplete="new-password" className="campo" />
          <p className="ayuda">Mínimo {MIN_PASSWORD} caracteres. Mejor una frase: «Mi-cafe-de-las-7-am».</p>
        </div>
        <div>
          <label htmlFor="password2" className="etiqueta">Repite la contraseña</label>
          <input id="password2" name="password2" type="password" required minLength={MIN_PASSWORD} autoComplete="new-password" className="campo" />
        </div>
        <SubmitButton className="boton w-full" pendingText="Creando…">Crear cuenta</SubmitButton>
      </ActionForm>
    </div>
  );
}
