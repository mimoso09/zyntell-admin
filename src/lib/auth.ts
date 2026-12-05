/**
 * auth.ts — Usuarios, sesiones, 2FA, invitaciones y freno a intentos fallidos.
 * Lógica pura sobre la base: no toca cookies ni Next.js (eso vive en
 * src/lib/server/session.ts), así se puede probar con tsx.
 *
 * Flujo:
 *  1. Primer arranque: /setup con ADMIN_SETUP_TOKEN crea al primer usuario.
 *  2. Correo + contraseña → sesión en etapa "password" (10 min).
 *  3. Si el usuario no tiene 2FA, la da de alta (QR + código) y recibe 10
 *     códigos de recuperación. Si ya tiene, escribe el código de su app.
 *  4. Código correcto → la sesión pasa a "full": 7 días como máximo y se
 *     cierra tras 24 h sin uso.
 *  - 5 contraseñas fallidas por correo (o 20 por IP) en 15 min → bloqueo 15 min.
 *  - 5 códigos fallidos en la misma sesión → se cierra la sesión.
 */

import crypto from "crypto";
import type { DB } from "./db";
import { DUMMY_PASSWORD_HASH, decrypt, encrypt, hashPassword, randomToken, sha256, verifyPassword } from "./crypto";
import { newTotpSecret, verifyTotp } from "./totp";
import { nowIso, nowMs } from "./time";
import { audit, type Actor } from "./audit";

export const PASSWORD_STAGE_MS = 10 * 60 * 1000;
export const SESSION_MAX_MS = 7 * 24 * 60 * 60 * 1000;
export const SESSION_IDLE_MS = 24 * 60 * 60 * 1000;
export const INVITE_MS = 48 * 60 * 60 * 1000;
const THROTTLE_WINDOW_MS = 15 * 60 * 1000;
const LOCK_MS = 15 * 60 * 1000;
const MAX_EMAIL_FAILURES = 5;
const MAX_IP_FAILURES = 20;
const MAX_MFA_ATTEMPTS = 5;
export const MIN_PASSWORD = 12;
/** Sin 0/o, 1/l/i para que se puedan copiar a mano sin confusión (31 símbolos → ~50 bits por código). */
const RECOVERY_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

export interface User {
  id: number;
  email: string;
  name: string;
  password_hash: string;
  totp_secret_enc: string | null;
  totp_enabled_at: string | null;
  totp_last_counter: number;
  created_at: string;
  last_login_at: string | null;
  disabled_at: string | null;
}

export interface Session {
  token_hash: string;
  user_id: number;
  stage: "password" | "full";
  created_at: string;
  last_seen_at: string;
  expires_at: string;
  ip: string | null;
  user_agent: string | null;
  mfa_attempts: number;
}

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function actorOf(user: Pick<User, "id" | "name">): Actor {
  return { userId: user.id, name: user.name };
}

export function countUsers(db: DB): number {
  return (db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n;
}

export function getUser(db: DB, id: number): User | undefined {
  return db.prepare("SELECT * FROM users WHERE id = ?").get(id) as User | undefined;
}

export function listUsers(db: DB): User[] {
  return db.prepare("SELECT * FROM users ORDER BY id").all() as User[];
}

export function passwordProblem(password: string, email?: string): string | null {
  if (password.length < MIN_PASSWORD) return `La contraseña debe tener al menos ${MIN_PASSWORD} caracteres.`;
  if (password.length > 200) return "La contraseña es demasiado larga.";
  const local = email ? email.split("@")[0].toLowerCase() : "";
  if (local.length >= 4 && password.toLowerCase().includes(local)) {
    return "La contraseña no debe contener tu correo.";
  }
  if (new Set(password).size < 5) return "La contraseña es demasiado repetitiva.";
  return null;
}

// ── Freno a intentos fallidos ────────────────────────────────────────────────

function throttleState(db: DB, key: string): { failures: number; lockedUntil: number | null } {
  const r = db.prepare("SELECT * FROM auth_throttle WHERE key = ?").get(key) as
    | { failures: number; window_start: string; locked_until: string | null }
    | undefined;
  if (!r) return { failures: 0, lockedUntil: null };
  const now = nowMs();
  const locked = r.locked_until ? Date.parse(r.locked_until) : null;
  if (locked && locked > now) return { failures: r.failures, lockedUntil: locked };
  if (now - Date.parse(r.window_start) > THROTTLE_WINDOW_MS) return { failures: 0, lockedUntil: null };
  return { failures: r.failures, lockedUntil: null };
}

function recordFailure(db: DB, key: string, max: number): void {
  const st = throttleState(db, key);
  const now = nowMs();
  const failures = st.failures + 1;
  const lockedUntil = failures >= max ? new Date(now + LOCK_MS).toISOString() : null;
  db.prepare(
    `INSERT INTO auth_throttle (key, failures, window_start, locked_until) VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       failures = excluded.failures,
       window_start = CASE WHEN ? THEN excluded.window_start ELSE auth_throttle.window_start END,
       locked_until = excluded.locked_until`
  ).run(key, failures, new Date(now).toISOString(), lockedUntil, st.failures === 0 ? 1 : 0);
}

function clearFailures(db: DB, key: string): void {
  db.prepare("DELETE FROM auth_throttle WHERE key = ?").run(key);
}

// ── Sesiones ─────────────────────────────────────────────────────────────────

export function createSession(
  db: DB, userId: number, stage: Session["stage"], meta: { ip?: string | null; userAgent?: string | null } = {}
): string {
  const token = randomToken();
  const now = nowMs();
  const expires = now + (stage === "full" ? SESSION_MAX_MS : PASSWORD_STAGE_MS);
  db.prepare(
    `INSERT INTO sessions (token_hash, user_id, stage, created_at, last_seen_at, expires_at, ip, user_agent)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(sha256(token), userId, stage, new Date(now).toISOString(), new Date(now).toISOString(),
    new Date(expires).toISOString(), meta.ip ?? null, (meta.userAgent ?? "").slice(0, 300) || null);
  return token;
}

export interface SessionInfo {
  session: Session;
  user: User;
}

/** Sesión válida para el token, o null. Actualiza "última vez visto" (cada minuto como máximo). */
export function getSession(db: DB, token: string | undefined | null): SessionInfo | null {
  if (!token || token.length > 200) return null;
  const hash = sha256(token);
  const s = db.prepare("SELECT * FROM sessions WHERE token_hash = ?").get(hash) as Session | undefined;
  if (!s) return null;
  const now = nowMs();
  const idleLimit = s.stage === "full" ? SESSION_IDLE_MS : PASSWORD_STAGE_MS;
  if (Date.parse(s.expires_at) <= now || now - Date.parse(s.last_seen_at) > idleLimit) {
    db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hash);
    return null;
  }
  const user = getUser(db, s.user_id);
  if (!user || user.disabled_at) {
    db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hash);
    return null;
  }
  if (now - Date.parse(s.last_seen_at) > 60_000) {
    const iso = new Date(now).toISOString();
    db.prepare("UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?").run(iso, hash);
    s.last_seen_at = iso;
  }
  return { session: s, user };
}

export function deleteSession(db: DB, token: string): void {
  db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha256(token));
}

export function deleteSessionByHash(db: DB, userId: number, tokenHash: string): boolean {
  return db.prepare("DELETE FROM sessions WHERE token_hash = ? AND user_id = ?").run(tokenHash, userId).changes > 0;
}

export function listSessions(db: DB, userId: number): Session[] {
  return db.prepare("SELECT * FROM sessions WHERE user_id = ? AND stage = 'full' ORDER BY last_seen_at DESC").all(userId) as Session[];
}

export function pruneSessions(db: DB): number {
  const now = nowMs();
  const rows = db.prepare("SELECT token_hash, stage, expires_at, last_seen_at FROM sessions").all() as Session[];
  let n = 0;
  for (const s of rows) {
    const idle = s.stage === "full" ? SESSION_IDLE_MS : PASSWORD_STAGE_MS;
    if (Date.parse(s.expires_at) <= now || now - Date.parse(s.last_seen_at) > idle) {
      db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(s.token_hash);
      n++;
    }
  }
  return n;
}

// ── Primer usuario e invitaciones ────────────────────────────────────────────

export type CreateUserResult = { ok: true; user: User } | { ok: false; error: string };

function insertUser(db: DB, email: string, name: string, password: string): CreateUserResult {
  const e = email.trim().toLowerCase();
  const n = name.trim();
  if (!EMAIL_RE.test(e) || e.length > 200) return { ok: false, error: "Escribe un correo válido." };
  if (n.length < 2 || n.length > 80) return { ok: false, error: "Escribe tu nombre." };
  const pp = passwordProblem(password, e);
  if (pp) return { ok: false, error: pp };
  if (db.prepare("SELECT 1 FROM users WHERE email = ?").get(e)) return { ok: false, error: "Ese correo ya tiene usuario." };
  const id = db.prepare("INSERT INTO users (email, name, password_hash, created_at) VALUES (?, ?, ?, ?)")
    .run(e, n, hashPassword(password), nowIso()).lastInsertRowid as number;
  return { ok: true, user: getUser(db, id)! };
}

/** Solo funciona mientras no exista ningún usuario. */
export function createFirstUser(db: DB, email: string, name: string, password: string): CreateUserResult {
  return db.transaction((): CreateUserResult => {
    if (countUsers(db) > 0) return { ok: false, error: "El panel ya tiene usuarios. Inicia sesión." };
    const r = insertUser(db, email, name, password);
    if (r.ok) audit(db, actorOf(r.user), { action: "crear", entityType: "usuario", entityId: r.user.id, summary: `Creó la cuenta inicial (${r.user.name})` });
    return r;
  })();
}

export function createInvite(db: DB, email: string, by: Actor): { ok: true; token: string } | { ok: false; error: string } {
  const e = email.trim().toLowerCase();
  if (!EMAIL_RE.test(e)) return { ok: false, error: "Escribe un correo válido." };
  if (db.prepare("SELECT 1 FROM users WHERE email = ?").get(e)) return { ok: false, error: "Ese correo ya tiene usuario." };
  const token = randomToken();
  db.transaction(() => {
    db.prepare("UPDATE invites SET revoked_at = ? WHERE email = ? AND used_at IS NULL AND revoked_at IS NULL").run(nowIso(), e);
    db.prepare("INSERT INTO invites (token_hash, email, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?)")
      .run(sha256(token), e, by.userId, nowIso(), new Date(nowMs() + INVITE_MS).toISOString());
    audit(db, by, { action: "invitar", entityType: "usuario", summary: `Invitó a ${e} (válida 48 h)` });
  })();
  return { ok: true, token };
}

export function findInvite(db: DB, token: string): { email: string } | null {
  if (!token || token.length > 200) return null;
  const r = db.prepare("SELECT * FROM invites WHERE token_hash = ?").get(sha256(token)) as
    | { email: string; expires_at: string; used_at: string | null; revoked_at: string | null }
    | undefined;
  if (!r || r.used_at || r.revoked_at || Date.parse(r.expires_at) <= nowMs()) return null;
  return { email: r.email };
}

export function acceptInvite(db: DB, token: string, name: string, password: string): CreateUserResult {
  return db.transaction((): CreateUserResult => {
    const inv = findInvite(db, token);
    if (!inv) return { ok: false, error: "La invitación no es válida o ya caducó. Pide una nueva." };
    const r = insertUser(db, inv.email, name, password);
    if (!r.ok) return r;
    db.prepare("UPDATE invites SET used_at = ? WHERE token_hash = ?").run(nowIso(), sha256(token));
    audit(db, actorOf(r.user), { action: "crear", entityType: "usuario", entityId: r.user.id, summary: `Aceptó la invitación (${r.user.name})` });
    return r;
  })();
}

export function listPendingInvites(db: DB): { email: string; created_at: string; expires_at: string }[] {
  return db.prepare(
    "SELECT email, created_at, expires_at FROM invites WHERE used_at IS NULL AND revoked_at IS NULL AND expires_at > ? ORDER BY created_at DESC"
  ).all(nowIso()) as { email: string; created_at: string; expires_at: string }[];
}

// ── Inicio de sesión ─────────────────────────────────────────────────────────

export type LoginResult =
  | { ok: true; token: string; user: User; needsEnrollment: boolean }
  | { ok: false; error: "invalid" | "locked" };

export function loginWithPassword(
  db: DB, email: string, password: string, meta: { ip?: string | null; userAgent?: string | null } = {}
): LoginResult {
  const e = email.trim().toLowerCase().slice(0, 200);
  const ipKey = `ip:${meta.ip ?? "?"}`;
  const emailKey = `email:${e}`;
  if (throttleState(db, emailKey).lockedUntil || throttleState(db, ipKey).lockedUntil) {
    return { ok: false, error: "locked" };
  }
  const user = db.prepare("SELECT * FROM users WHERE email = ?").get(e) as User | undefined;
  // Siempre se calcula un scrypt, exista o no el correo: mismo tiempo de respuesta.
  const good = verifyPassword(password.slice(0, 200), user?.password_hash ?? DUMMY_PASSWORD_HASH);
  if (!user || !good || user.disabled_at) {
    recordFailure(db, emailKey, MAX_EMAIL_FAILURES);
    recordFailure(db, ipKey, MAX_IP_FAILURES);
    return { ok: false, error: throttleState(db, emailKey).lockedUntil ? "locked" : "invalid" };
  }
  clearFailures(db, emailKey);
  const token = createSession(db, user.id, "password", meta);
  return { ok: true, token, user, needsEnrollment: !user.totp_enabled_at };
}

// ── 2FA ──────────────────────────────────────────────────────────────────────

/** Genera (o reutiliza mientras no se confirme) el secreto para dar de alta el 2FA. */
export function beginTotpEnrollment(db: DB, userId: number): string {
  const u = getUser(db, userId)!;
  if (u.totp_enabled_at) throw new Error("El 2FA ya está activo");
  if (u.totp_secret_enc) return decrypt(u.totp_secret_enc);
  const secret = newTotpSecret();
  db.prepare("UPDATE users SET totp_secret_enc = ? WHERE id = ?").run(encrypt(secret), userId);
  return secret;
}

function newRecoveryCodes(db: DB, userId: number): string[] {
  db.prepare("DELETE FROM recovery_codes WHERE user_id = ?").run(userId);
  const codes: string[] = [];
  for (let i = 0; i < 10; i++) {
    const raw = Array.from({ length: 10 }, () => RECOVERY_ALPHABET[crypto.randomInt(RECOVERY_ALPHABET.length)]).join("");
    const code = `${raw.slice(0, 5)}-${raw.slice(5, 10)}`;
    codes.push(code);
    db.prepare("INSERT INTO recovery_codes (user_id, code_hash) VALUES (?, ?)").run(userId, sha256(code));
  }
  return codes;
}

export type MfaResult =
  | { ok: true; fullToken: string; recoveryCodes?: string[] }
  | { ok: false; error: "invalid" | "too_many" | "expired" };

function bumpAttempts(db: DB, s: Session): MfaResult {
  const n = s.mfa_attempts + 1;
  if (n >= MAX_MFA_ATTEMPTS) {
    db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(s.token_hash);
    return { ok: false, error: "too_many" };
  }
  db.prepare("UPDATE sessions SET mfa_attempts = ? WHERE token_hash = ?").run(n, s.token_hash);
  return { ok: false, error: "invalid" };
}

/** Cambia la sesión en etapa "password" por una sesión completa nueva (otro token). */
function promote(db: DB, s: Session, meta: { ip?: string | null; userAgent?: string | null }): string {
  db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(s.token_hash);
  db.prepare("UPDATE users SET last_login_at = ? WHERE id = ?").run(nowIso(), s.user_id);
  return createSession(db, s.user_id, "full", meta);
}

export function confirmTotpEnrollment(
  db: DB, passwordToken: string, code: string, meta: { ip?: string | null; userAgent?: string | null } = {}
): MfaResult {
  return db.transaction((): MfaResult => {
    const info = getSession(db, passwordToken);
    if (!info || info.session.stage !== "password") return { ok: false, error: "expired" };
    const u = info.user;
    if (u.totp_enabled_at || !u.totp_secret_enc) return { ok: false, error: "expired" };
    const counter = verifyTotp(decrypt(u.totp_secret_enc), code, nowMs());
    if (counter === null) return bumpAttempts(db, info.session);
    db.prepare("UPDATE users SET totp_enabled_at = ?, totp_last_counter = ? WHERE id = ?").run(nowIso(), counter, u.id);
    const recoveryCodes = newRecoveryCodes(db, u.id);
    audit(db, actorOf(u), { action: "activar_2fa", entityType: "usuario", entityId: u.id, summary: "Activó la verificación en dos pasos" });
    return { ok: true, fullToken: promote(db, info.session, meta), recoveryCodes };
  })();
}

export function verifySecondFactor(
  db: DB, passwordToken: string, code: string, meta: { ip?: string | null; userAgent?: string | null } = {}
): MfaResult {
  return db.transaction((): MfaResult => {
    const info = getSession(db, passwordToken);
    if (!info || info.session.stage !== "password") return { ok: false, error: "expired" };
    const u = info.user;
    if (!u.totp_enabled_at || !u.totp_secret_enc) return { ok: false, error: "expired" };
    const clean = code.trim().toLowerCase();
    if (/^\d{3}\s?\d{3}$/.test(clean)) {
      const counter = verifyTotp(decrypt(u.totp_secret_enc), clean, nowMs(), u.totp_last_counter);
      if (counter === null) return bumpAttempts(db, info.session);
      db.prepare("UPDATE users SET totp_last_counter = ? WHERE id = ?").run(counter, u.id);
      return { ok: true, fullToken: promote(db, info.session, meta) };
    }
    // Código de recuperación (un solo uso).
    const rc = db.prepare("SELECT id FROM recovery_codes WHERE user_id = ? AND code_hash = ? AND used_at IS NULL")
      .get(u.id, sha256(clean)) as { id: number } | undefined;
    if (!rc) return bumpAttempts(db, info.session);
    db.prepare("UPDATE recovery_codes SET used_at = ? WHERE id = ?").run(nowIso(), rc.id);
    audit(db, actorOf(u), { action: "codigo_recuperacion", entityType: "usuario", entityId: u.id, summary: "Entró con un código de recuperación" });
    return { ok: true, fullToken: promote(db, info.session, meta) };
  })();
}

export function remainingRecoveryCodes(db: DB, userId: number): number {
  return (db.prepare("SELECT COUNT(*) AS n FROM recovery_codes WHERE user_id = ? AND used_at IS NULL").get(userId) as { n: number }).n;
}

export function regenerateRecoveryCodes(db: DB, user: User): string[] {
  return db.transaction(() => {
    const codes = newRecoveryCodes(db, user.id);
    audit(db, actorOf(user), { action: "codigos_recuperacion", entityType: "usuario", entityId: user.id, summary: "Generó códigos de recuperación nuevos" });
    return codes;
  })();
}

export function changePassword(
  db: DB, user: User, current: string, next: string, keepTokenHash: string
): { ok: true } | { ok: false; error: string } {
  if (!verifyPassword(current, user.password_hash)) return { ok: false, error: "La contraseña actual no es correcta." };
  const pp = passwordProblem(next, user.email);
  if (pp) return { ok: false, error: pp };
  db.transaction(() => {
    db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hashPassword(next), user.id);
    // Cierra las demás sesiones.
    db.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?").run(user.id, keepTokenHash);
    audit(db, actorOf(user), { action: "cambiar_contrasena", entityType: "usuario", entityId: user.id, summary: "Cambió su contraseña y cerró sus otras sesiones" });
  })();
  return { ok: true };
}

export function setUserDisabled(db: DB, by: User, targetId: number, disabled: boolean): { ok: true } | { ok: false; error: string } {
  if (by.id === targetId) return { ok: false, error: "No puedes desactivar tu propio usuario." };
  const t = getUser(db, targetId);
  if (!t) return { ok: false, error: "Usuario no encontrado." };
  db.transaction(() => {
    db.prepare("UPDATE users SET disabled_at = ? WHERE id = ?").run(disabled ? nowIso() : null, targetId);
    if (disabled) db.prepare("DELETE FROM sessions WHERE user_id = ?").run(targetId);
    audit(db, actorOf(by), { action: disabled ? "desactivar" : "reactivar", entityType: "usuario", entityId: targetId, summary: `${disabled ? "Desactivó" : "Reactivó"} a ${t.name}` });
  })();
  return { ok: true };
}

/** Quita el 2FA de otro usuario (perdió su teléfono y sus códigos): la próxima vez lo vuelve a dar de alta. */
export function resetUserTotp(db: DB, by: User, targetId: number): { ok: true } | { ok: false; error: string } {
  if (by.id === targetId) return { ok: false, error: "Para tu propio 2FA usa tus códigos de recuperación." };
  const t = getUser(db, targetId);
  if (!t) return { ok: false, error: "Usuario no encontrado." };
  db.transaction(() => {
    db.prepare("UPDATE users SET totp_secret_enc = NULL, totp_enabled_at = NULL, totp_last_counter = -1 WHERE id = ?").run(targetId);
    db.prepare("DELETE FROM recovery_codes WHERE user_id = ?").run(targetId);
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(targetId);
    audit(db, actorOf(by), { action: "reiniciar_2fa", entityType: "usuario", entityId: targetId, summary: `Reinició el 2FA de ${t.name}` });
  })();
  return { ok: true };
}
