/**
 * session.ts — Cookies de sesión y protección de páginas (solo servidor).
 *
 * La cookie solo lleva el token; en la base está su SHA-256. En producción se
 * llama __Host-zad_session: el navegador la exige segura (HTTPS), sin dominio
 * y con path=/, así ningún subdominio la puede pisar.
 */
import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { actorOf, getSession, PASSWORD_STAGE_MS, SESSION_MAX_MS, type SessionInfo, type User } from "@/lib/auth";
import type { Actor } from "@/lib/audit";

const PROD = process.env.NODE_ENV === "production";
export const SESSION_COOKIE = PROD ? "__Host-zad_session" : "zad_session";
export const THEME_COOKIE = "zad_tema";

export async function readSessionToken(): Promise<string | undefined> {
  return (await cookies()).get(SESSION_COOKIE)?.value;
}

export async function setSessionCookie(token: string, stage: "password" | "full"): Promise<void> {
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: PROD,
    sameSite: "lax",
    path: "/",
    maxAge: Math.floor((stage === "full" ? SESSION_MAX_MS : PASSWORD_STAGE_MS) / 1000),
  });
}

export async function clearSessionCookie(): Promise<void> {
  (await cookies()).set(SESSION_COOKIE, "", { httpOnly: true, secure: PROD, sameSite: "lax", path: "/", maxAge: 0 });
}

/** IP del visitante (EasyPanel/Traefik pone x-forwarded-for) y navegador. */
export async function requestMeta(): Promise<{ ip: string | null; userAgent: string | null }> {
  const h = await headers();
  const xff = h.get("x-forwarded-for");
  const ip = (xff ? xff.split(",")[0] : h.get("x-real-ip"))?.trim().slice(0, 64) || null;
  return { ip, userAgent: h.get("user-agent")?.slice(0, 300) ?? null };
}

/** Sesión completa (con 2FA) o null. */
export async function currentSession(): Promise<SessionInfo | null> {
  const info = getSession(getDb(), await readSessionToken());
  return info && info.session.stage === "full" ? info : null;
}

/** Para páginas y acciones del panel: sin sesión completa → /login. */
export async function requireUser(): Promise<{ user: User; actor: Actor; tokenHash: string }> {
  const info = await currentSession();
  if (!info) redirect("/login");
  return { user: info.user, actor: actorOf(info.user), tokenHash: info.session.token_hash };
}

/** Para las pantallas del segundo paso: sesión en etapa "password" o null. */
export async function passwordStageSession(): Promise<SessionInfo | null> {
  const info = getSession(getDb(), await readSessionToken());
  return info && info.session.stage === "password" ? info : null;
}

export async function themePreference(): Promise<"light" | "dark" | "system"> {
  const v = (await cookies()).get(THEME_COOKIE)?.value;
  return v === "light" || v === "dark" ? v : "system";
}
