/**
 * crypto.ts — Contraseñas, tokens y cifrado en reposo. Solo node:crypto.
 *
 * - Contraseñas: scrypt (N=2^15, r=8, p=1) con sal aleatoria de 16 bytes.
 * - Tokens (sesión, invitación, bots): 32 bytes aleatorios; en la base solo se
 *   guarda su SHA-256, nunca el token.
 * - Secretos 2FA: AES-256-GCM con APP_ENCRYPTION_KEY (32 bytes en base64).
 */

import crypto from "crypto";

const SCRYPT = { N: 1 << 15, r: 8, p: 1, keylen: 32, maxmem: 64 * 1024 * 1024 };

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password.normalize("NFKC"), salt, SCRYPT.keylen, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, n, r, p, saltB64, hashB64] = parts;
  const expected = Buffer.from(hashB64, "base64");
  const got = crypto.scryptSync(password.normalize("NFKC"), Buffer.from(saltB64, "base64"), expected.length, {
    N: Number(n), r: Number(r), p: Number(p), maxmem: SCRYPT.maxmem,
  });
  return got.length === expected.length && crypto.timingSafeEqual(got, expected);
}

/** Hash de una contraseña que nunca coincide: iguala el tiempo de respuesta cuando el correo no existe. */
export const DUMMY_PASSWORD_HASH = hashPassword(crypto.randomBytes(16).toString("hex"));

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function sha256(v: string | Buffer): string {
  return crypto.createHash("sha256").update(v).digest("hex");
}

export function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function encryptionKey(): Buffer {
  const raw = process.env.APP_ENCRYPTION_KEY ?? "";
  const key = Buffer.from(raw, "base64");
  if (key.length === 32) return key;
  if (process.env.NODE_ENV === "production") {
    throw new Error("APP_ENCRYPTION_KEY falta o no mide 32 bytes en base64");
  }
  // Desarrollo y pruebas: llave fija conocida. Nunca en producción.
  return crypto.createHash("sha256").update("zyntell-admin-dev-key").digest();
}

/** AES-256-GCM → "v1.<iv>.<tag>.<datos>" en base64url. */
export function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
}

export function decrypt(box: string): string {
  const [v, iv, tag, data] = box.split(".");
  if (v !== "v1" || !iv || !tag || data === undefined) throw new Error("Formato cifrado desconocido");
  const d = crypto.createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
}
