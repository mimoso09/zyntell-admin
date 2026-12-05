"use server";

import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import {
  acceptInvite, confirmTotpEnrollment, countUsers, createFirstUser, createSession, deleteSession, loginWithPassword, verifySecondFactor,
} from "@/lib/auth";
import { safeEqual } from "@/lib/crypto";
import { clearSessionCookie, passwordStageSession, readSessionToken, requestMeta, setSessionCookie } from "@/lib/server/session";
import type { FormState } from "@/components/forms";

/** Solo rutas internas ("/clientes/3"), nunca a otro sitio. */
function safeNext(v: FormDataEntryValue | null): string {
  const s = typeof v === "string" ? v : "";
  return s.startsWith("/") && !s.startsWith("//") && !s.startsWith("/\\") && !s.startsWith("/login") ? s.slice(0, 300) : "/";
}

const str = (fd: FormData, k: string, max = 300) => String(fd.get(k) ?? "").slice(0, max);

export async function loginAction(_: FormState, fd: FormData): Promise<FormState> {
  const db = getDb();
  const r = loginWithPassword(db, str(fd, "email", 200), str(fd, "password", 200), await requestMeta());
  if (!r.ok) {
    return { error: r.error === "locked" ? "Demasiados intentos. Espera 15 minutos y vuelve a intentar." : "Correo o contraseña incorrectos." };
  }
  await setSessionCookie(r.token, "password");
  const next = safeNext(fd.get("siguiente"));
  redirect(r.needsEnrollment ? "/login/activar" : `/login/verificar${next !== "/" ? `?siguiente=${encodeURIComponent(next)}` : ""}`);
}

export async function verifyAction(_: FormState, fd: FormData): Promise<FormState> {
  const token = await readSessionToken();
  if (!token) redirect("/login");
  const r = verifySecondFactor(getDb(), token, str(fd, "code", 40), await requestMeta());
  if (!r.ok) {
    if (r.error === "invalid") return { error: "Código incorrecto. Revisa que la hora de tu teléfono esté bien." };
    await clearSessionCookie();
    return { error: r.error === "too_many" ? "Demasiados códigos incorrectos. Vuelve a iniciar sesión." : "La sesión caducó. Vuelve a iniciar sesión.", data: { restart: true } };
  }
  await setSessionCookie(r.fullToken, "full");
  redirect(safeNext(fd.get("siguiente")));
}

export async function enrollAction(_: FormState, fd: FormData): Promise<FormState> {
  const token = await readSessionToken();
  if (!token) redirect("/login");
  const r = confirmTotpEnrollment(getDb(), token, str(fd, "code", 40), await requestMeta());
  if (!r.ok) {
    if (r.error === "invalid") return { error: "Código incorrecto. Escribe el de 6 dígitos que muestra la app ahora." };
    await clearSessionCookie();
    return { error: r.error === "too_many" ? "Demasiados códigos incorrectos. Vuelve a iniciar sesión." : "La sesión caducó. Vuelve a iniciar sesión.", data: { restart: true } };
  }
  await setSessionCookie(r.fullToken, "full");
  return { ok: "Verificación en dos pasos activada.", data: { codes: r.recoveryCodes } };
}

export async function setupAction(_: FormState, fd: FormData): Promise<FormState> {
  const db = getDb();
  if (countUsers(db) > 0) redirect("/login");
  const expected = process.env.ADMIN_SETUP_TOKEN ?? "";
  if (expected.length < 24) return { error: "Falta configurar ADMIN_SETUP_TOKEN (24 caracteres o más) en EasyPanel." };
  // Pausa fija: frena a quien intente adivinar la llave.
  await new Promise((r) => setTimeout(r, 600));
  if (!safeEqual(str(fd, "setup_token", 200), expected)) return { error: "La llave de instalación no es correcta." };
  if (str(fd, "password", 200) !== str(fd, "password2", 200)) return { error: "Las contraseñas no coinciden." };
  const r = createFirstUser(db, str(fd, "email", 200), str(fd, "name", 80), str(fd, "password", 200));
  if (!r.ok) return { error: r.error };
  await setSessionCookie(createSession(db, r.user.id, "password", await requestMeta()), "password");
  redirect("/login/activar");
}

export async function acceptInviteAction(token: string, _: FormState, fd: FormData): Promise<FormState> {
  if (str(fd, "password", 200) !== str(fd, "password2", 200)) return { error: "Las contraseñas no coinciden." };
  const db = getDb();
  const r = acceptInvite(db, token, str(fd, "name", 80), str(fd, "password", 200));
  if (!r.ok) return { error: r.error };
  await setSessionCookie(createSession(db, r.user.id, "password", await requestMeta()), "password");
  redirect("/login/activar");
}

export async function logoutAction(): Promise<void> {
  const token = await readSessionToken();
  if (token) deleteSession(getDb(), token);
  await clearSessionCookie();
  redirect("/login");
}

/** Abandona el segundo paso y vuelve a empezar. */
export async function restartLoginAction(): Promise<void> {
  const info = await passwordStageSession();
  const token = await readSessionToken();
  if (info && token) deleteSession(getDb(), token);
  await clearSessionCookie();
  redirect("/login");
}
