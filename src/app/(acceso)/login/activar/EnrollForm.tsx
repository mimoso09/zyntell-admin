"use client";

import Link from "next/link";
import { useActionState } from "react";
import { ShieldCheck } from "lucide-react";
import { CopyButton, FormMessage, SubmitButton } from "@/components/forms";
import { enrollAction } from "../../actions";

export function EnrollForm({ qr, secret, name }: { qr?: string; secret?: string; name?: string }) {
  const [state, action] = useActionState(enrollAction, null);
  const codes = (state?.data?.codes as string[] | undefined) ?? null;

  if (codes) {
    return (
      <div>
        <div className="flex items-center gap-2 text-ok-ink">
          <ShieldCheck className="size-5" aria-hidden />
          <h1 className="tecnica text-xl font-extrabold">Listo, cuenta protegida</h1>
        </div>
        <p className="mt-2 text-sm text-ink-soft">
          Guarda estos <strong>códigos de recuperación</strong> en un lugar seguro (tu gestor de contraseñas o impresos). Cada uno sirve
          <strong> una sola vez</strong> para entrar si pierdes tu teléfono. No se volverán a mostrar.
        </p>
        <ol className="mono cifras mt-4 grid grid-cols-2 gap-2 rounded-lg border border-line bg-surface-2 p-3 text-sm">
          {codes.map((c) => <li key={c} className="text-center">{c}</li>)}
        </ol>
        <div className="mt-4 flex flex-wrap gap-2">
          <CopyButton text={codes.join("\n")} label="Copiar códigos" className="boton-borde flex-1" />
          <Link href="/" className="boton flex-1">Ya los guardé, entrar</Link>
        </div>
      </div>
    );
  }

  if (!qr) {
    return (
      <div>
        <h1 className="tecnica text-xl font-extrabold">Verificación activa</h1>
        <p className="mt-2 text-sm text-ink-soft">Tu cuenta ya tiene la verificación en dos pasos.</p>
        <Link href="/" className="boton mt-5 w-full">Ir al panel</Link>
      </div>
    );
  }

  return (
    <div>
      <h1 className="tecnica text-xl font-extrabold">Activa la verificación en dos pasos</h1>
      <p className="mt-1 text-sm text-ink-soft">
        {name ? `${name}, es` : "Es"} obligatoria. Usa Google Authenticator, Microsoft Authenticator, 1Password o similar.
      </p>
      <ol className="mt-4 space-y-3 text-sm">
        <li><span className="font-semibold">1.</span> En la app, agrega una cuenta y escanea este código:</li>
      </ol>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={qr} alt="Código QR para la app de autenticación" width={184} height={184} className="mx-auto my-3 rounded-lg border border-line bg-white p-2" />
      <details className="text-sm">
        <summary className="cursor-pointer font-semibold text-brand-ink">¿No puedes escanear? Escribe la clave</summary>
        <div className="mt-2 flex items-center gap-2">
          <code className="mono flex-1 break-all rounded-md bg-surface-2 px-2 py-1.5 text-xs">{secret}</code>
          <CopyButton text={(secret ?? "").replace(/\s/g, "")} />
        </div>
      </details>
      <form action={action} className="mt-4 space-y-3">
        <label htmlFor="code" className="etiqueta"><span className="font-semibold">2.</span> Escribe el código de 6 dígitos que aparece</label>
        <input id="code" name="code" required autoComplete="one-time-code" inputMode="numeric" maxLength={7} placeholder="123 456"
          className="campo mono cifras text-center text-xl tracking-[0.3em]" />
        <SubmitButton className="boton w-full" pendingText="Activando…">Activar y continuar</SubmitButton>
        <FormMessage state={state} />
      </form>
    </div>
  );
}
