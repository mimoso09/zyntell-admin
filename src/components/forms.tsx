"use client";

/**
 * Formularios del panel: cada uno llama a una acción del servidor y muestra
 * su error o su confirmación sin recargar. Funcionan aun antes de que cargue
 * JavaScript (el navegador manda el formulario normal).
 */
import { useActionState, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Check, CircleAlert, Copy, LoaderCircle, X } from "lucide-react";

export type FormState = { error?: string; ok?: string; at?: number; data?: Record<string, unknown> } | null;
export type FormAction = (state: FormState, formData: FormData) => Promise<FormState>;

/**
 * Qué mostrar con lo que regresa la acción. Es un dato (no una función) para
 * que las páginas del servidor lo puedan pasar a este componente del navegador.
 */
export type Reveal =
  | { kind: "codes" } // data.codes: códigos de recuperación
  | { kind: "link" } // data.link: liga de invitación
  | { kind: "token"; publicUrl: string }; // data.token: llave de un bot

export function ActionForm({
  action,
  children,
  className = "",
  closeOnOk = false,
  resetOnOk = false,
  render,
  reveal,
}: {
  action: FormAction;
  children?: ReactNode;
  className?: string;
  /** Si está dentro de un modal, lo cierra al terminar bien. */
  closeOnOk?: boolean;
  resetOnOk?: boolean;
  /** Solo desde otros componentes del navegador: dibuja algo con lo que regresó la acción. */
  render?: (state: FormState) => ReactNode;
  /** Desde páginas del servidor: muestra códigos, una liga o una llave que regresó la acción. */
  reveal?: Reveal;
}) {
  const [state, formAction] = useActionState(action, null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (!state?.ok) return;
    if (resetOnOk) ref.current?.reset();
    if (closeOnOk) ref.current?.closest("dialog")?.close();
  }, [state, closeOnOk, resetOnOk]);
  return (
    <form ref={ref} action={formAction} className={className} noValidate={false}>
      {children}
      {render?.(state)}
      {reveal ? <RevealBox reveal={reveal} state={state} /> : null}
      <FormMessage state={state} />
    </form>
  );
}

function RevealBox({ reveal, state }: { reveal: Reveal; state: FormState }) {
  const d = state?.data;
  if (reveal.kind === "codes") {
    const codes = d?.codes as string[] | undefined;
    if (!codes) return null;
    return (
      <div className="mt-4">
        <p className="mb-2 text-sm font-semibold text-gold-ink">Guárdalos en un lugar seguro. No se volverán a mostrar.</p>
        <ol className="mono cifras grid grid-cols-2 gap-2 rounded-lg border border-line bg-surface-2 p-3 text-sm">
          {codes.map((c) => <li key={c} className="text-center">{c}</li>)}
        </ol>
        <div className="mt-2 flex justify-end"><CopyButton text={codes.join("\n")} label="Copiar códigos" /></div>
      </div>
    );
  }
  if (reveal.kind === "link") {
    const link = d?.link as string | undefined;
    if (!link) return null;
    return (
      <div className="mt-4 rounded-lg border border-gold/60 bg-gold-soft p-3">
        <p className="mb-1.5 text-xs font-semibold text-gold-ink">Mándala por un canal privado. Sirve una vez y vence en 48 h.</p>
        <code className="mono block break-all text-xs">{link}</code>
        <div className="mt-2 flex justify-end"><CopyButton text={link} label="Copiar liga" /></div>
      </div>
    );
  }
  const token = d?.token as string | undefined;
  if (!token) return null;
  const env = `ZYNTELL_ADMIN_URL=${reveal.publicUrl}\nZYNTELL_ADMIN_TOKEN=${token}`;
  return (
    <div className="mt-4 rounded-lg border border-gold/60 bg-gold-soft p-3 text-sm">
      <p className="font-semibold text-gold-ink">Copia esto en las variables del bot en EasyPanel. No se volverá a mostrar.</p>
      <pre className="mono mt-2 overflow-x-auto whitespace-pre rounded-md bg-surface p-2 text-xs">{env}</pre>
      <div className="mt-2 flex justify-end"><CopyButton text={env} label="Copiar variables" /></div>
      <p className="mt-2 text-xs text-ink-soft">No la pegues en chats ni la mandes por correo. Si se expone, usa «Cambiar llave».</p>
    </div>
  );
}

export function FormMessage({ state }: { state: FormState }) {
  if (state?.error) {
    return (
      <p role="alert" className="mt-3 flex items-start gap-2 rounded-lg border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger-ink">
        <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>{state.error}</span>
      </p>
    );
  }
  if (state?.ok) {
    return (
      <p role="status" className="mt-3 flex items-start gap-2 rounded-lg border border-ok/40 bg-ok-soft px-3 py-2 text-sm text-ok-ink">
        <Check className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>{state.ok}</span>
      </p>
    );
  }
  return null;
}

export function SubmitButton({
  children,
  className = "boton",
  pendingText = "Guardando…",
  confirm,
}: {
  children: ReactNode;
  className?: string;
  pendingText?: string;
  /** Pregunta antes de mandar (acciones que no se deshacen fácil). */
  confirm?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      className={className}
      disabled={pending}
      aria-disabled={pending}
      onClick={(e) => {
        if (confirm && !window.confirm(confirm)) e.preventDefault();
      }}
    >
      {pending ? (
        <>
          <LoaderCircle className="size-4 animate-spin" aria-hidden />
          {pendingText}
        </>
      ) : (
        children
      )}
    </button>
  );
}

/** Botón que abre un <dialog> con el contenido (normalmente un formulario). */
export function Modal({
  trigger,
  triggerClassName = "boton",
  title,
  description,
  children,
}: {
  trigger: ReactNode;
  triggerClassName?: string;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  return (
    <>
      <button type="button" className={triggerClassName} onClick={() => ref.current?.showModal()}>
        {trigger}
      </button>
      <dialog ref={ref} className="modal" aria-labelledby={`${id}-t`}>
        <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div>
            <h2 id={`${id}-t`} className="tecnica text-lg font-bold">{title}</h2>
            {description ? <p className="mt-0.5 text-sm text-ink-soft">{description}</p> : null}
          </div>
          <button type="button" className="rounded-md p-1.5 text-ink-soft hover:bg-surface-2" aria-label="Cerrar" onClick={() => ref.current?.close()}>
            <X className="size-5" aria-hidden />
          </button>
        </div>
        <div className="px-5 py-4">{children}</div>
      </dialog>
    </>
  );
}

export function CopyButton({ text, label = "Copiar", className = "boton-borde boton-chico" }: { text: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={className}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
        } catch {
          const ta = document.createElement("textarea");
          ta.value = text;
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          ta.remove();
        }
        setDone(true);
        setTimeout(() => setDone(false), 1800);
      }}
    >
      {done ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
      {done ? "Copiado" : label}
    </button>
  );
}
