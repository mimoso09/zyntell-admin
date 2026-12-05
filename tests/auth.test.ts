import { test } from "node:test";
import assert from "node:assert/strict";
import { freshDb, setMxNow } from "./helpers";
import {
  acceptInvite, beginTotpEnrollment, changePassword, confirmTotpEnrollment, countUsers, createFirstUser, createInvite, findInvite,
  getSession, getUser, loginWithPassword, pruneSessions, remainingRecoveryCodes, resetUserTotp, setUserDisabled, verifySecondFactor,
  actorOf,
} from "../src/lib/auth";
import { hotp, totpAt, verifyTotp, base32Encode } from "../src/lib/totp";
import { decrypt, encrypt, hashPassword, verifyPassword } from "../src/lib/crypto";
import { nowMs } from "../src/lib/time";

const PASS = "Montaña-Azul-2026!";

function enrolledUser() {
  const db = freshDb();
  setMxNow("2026-12-05 10:00");
  const u = createFirstUser(db, "Mauro@Zyntell.com.mx", "Mauro", PASS);
  assert.ok(u.ok);
  const l = loginWithPassword(db, "mauro@zyntell.com.mx", PASS, { ip: "1.1.1.1" });
  assert.ok(l.ok && l.needsEnrollment);
  const secret = beginTotpEnrollment(db, l.user.id);
  const r = confirmTotpEnrollment(db, l.token, totpAt(secret, nowMs()));
  assert.ok(r.ok);
  return { db, secret, user: u.user, fullToken: r.fullToken, codes: r.recoveryCodes! };
}

test("TOTP: vector de la RFC 6238 (SHA-1, T=59 s)", () => {
  const secret = base32Encode(Buffer.from("12345678901234567890"));
  assert.equal(totpAt(secret, 59_000), "287082");
  assert.equal(hotp(secret, 1), "287082");
  assert.equal(verifyTotp(secret, "287 082", 59_000), 1);
  assert.equal(verifyTotp(secret, "287082", 59_000, 1), null, "el mismo código no se acepta dos veces");
});

test("contraseñas: scrypt verifica y rechaza; cifrado ida y vuelta", () => {
  const h = hashPassword("una contraseña larga");
  assert.ok(verifyPassword("una contraseña larga", h));
  assert.ok(!verifyPassword("otra contraseña larga", h));
  assert.equal(decrypt(encrypt("JBSWY3DPEHPK3PXP")), "JBSWY3DPEHPK3PXP");
  const box = encrypt("x");
  const tampered = box.slice(0, -2) + (box.endsWith("A") ? "BB" : "AA");
  assert.throws(() => decrypt(tampered));
});

test("primer usuario: solo una vez y con contraseña fuerte", () => {
  const db = freshDb();
  assert.equal(createFirstUser(db, "a@b.mx", "Ana", "corta").ok, false);
  assert.equal(createFirstUser(db, "a@b.mx", "Ana", "aaaaaaaaaaaaaaaa").ok, false, "repetitiva");
  assert.ok(createFirstUser(db, "a@b.mx", "Ana", PASS).ok);
  const again = createFirstUser(db, "c@d.mx", "Otro", PASS);
  assert.equal(again.ok, false);
  assert.equal(countUsers(db), 1);
});

test("login: 5 fallos bloquean el correo 15 min, aunque luego ponga la buena", () => {
  const db = freshDb();
  setMxNow("2026-12-05 10:00");
  createFirstUser(db, "a@b.mx", "Ana", PASS);
  for (let i = 0; i < 4; i++) assert.deepEqual(loginWithPassword(db, "a@b.mx", "mala-mala-mala", { ip: "9.9.9.9" }), { ok: false, error: "invalid" });
  assert.deepEqual(loginWithPassword(db, "a@b.mx", "mala-mala-mala", { ip: "9.9.9.9" }), { ok: false, error: "locked" });
  assert.deepEqual(loginWithPassword(db, "a@b.mx", PASS, { ip: "2.2.2.2" }), { ok: false, error: "locked" });
  setMxNow("2026-12-05 10:16");
  assert.ok(loginWithPassword(db, "a@b.mx", PASS, { ip: "2.2.2.2" }).ok);
});

test("login: correo inexistente responde igual que contraseña mala", () => {
  const db = freshDb();
  createFirstUser(db, "a@b.mx", "Ana", PASS);
  assert.deepEqual(loginWithPassword(db, "nadie@b.mx", PASS), { ok: false, error: "invalid" });
});

test("2FA: la sesión de contraseña no sirve como sesión completa; el código correcto la cambia por otra", () => {
  const db = freshDb();
  setMxNow("2026-12-05 10:00");
  createFirstUser(db, "a@b.mx", "Ana", PASS);
  const l = loginWithPassword(db, "a@b.mx", PASS);
  assert.ok(l.ok);
  assert.equal(getSession(db, l.token)!.session.stage, "password");
  const secret = beginTotpEnrollment(db, l.user.id);
  assert.equal(beginTotpEnrollment(db, l.user.id), secret, "mismo secreto mientras no se confirme");
  const r = confirmTotpEnrollment(db, l.token, totpAt(secret, nowMs()));
  assert.ok(r.ok);
  assert.equal(r.recoveryCodes!.length, 10);
  assert.ok(r.recoveryCodes!.every((c) => /^[a-z2-9]{5}-[a-z2-9]{5}$/.test(c)));
  assert.equal(new Set(r.recoveryCodes).size, 10);
  assert.equal(getSession(db, l.token), null, "el token de la etapa de contraseña ya no sirve");
  assert.equal(getSession(db, r.fullToken)!.session.stage, "full");
  assert.ok(getUser(db, l.user.id)!.totp_secret_enc!.startsWith("v1."), "el secreto se guarda cifrado");
});

test("2FA: no se puede reusar el mismo código en otro inicio de sesión", () => {
  const { db, secret } = enrolledUser();
  const code = totpAt(secret, nowMs());
  const l2 = loginWithPassword(db, "mauro@zyntell.com.mx", PASS);
  assert.ok(l2.ok && !l2.needsEnrollment);
  assert.deepEqual(verifySecondFactor(db, l2.token, code), { ok: false, error: "invalid" });
  setMxNow("2026-12-05 10:01");
  const ok = verifySecondFactor(db, l2.token, totpAt(secret, nowMs()));
  assert.ok(ok.ok);
});

test("2FA: 5 códigos malos cierran la sesión", () => {
  const { db } = enrolledUser();
  setMxNow("2026-12-05 11:00");
  const l = loginWithPassword(db, "mauro@zyntell.com.mx", PASS);
  assert.ok(l.ok);
  for (let i = 0; i < 4; i++) assert.deepEqual(verifySecondFactor(db, l.token, "000000"), { ok: false, error: "invalid" });
  assert.deepEqual(verifySecondFactor(db, l.token, "000000"), { ok: false, error: "too_many" });
  assert.equal(getSession(db, l.token), null);
});

test("2FA: código de recuperación sirve una sola vez", () => {
  const { db, codes, user } = enrolledUser();
  setMxNow("2026-12-05 12:00");
  const l = loginWithPassword(db, "mauro@zyntell.com.mx", PASS);
  assert.ok(l.ok);
  assert.ok(verifySecondFactor(db, l.token, codes[3].toUpperCase()).ok);
  assert.equal(remainingRecoveryCodes(db, user.id), 9);
  const l2 = loginWithPassword(db, "mauro@zyntell.com.mx", PASS);
  assert.ok(l2.ok);
  assert.deepEqual(verifySecondFactor(db, l2.token, codes[3]), { ok: false, error: "invalid" });
});

test("sesiones: la etapa de contraseña dura 10 min; la completa se cierra tras 24 h sin uso", () => {
  const { db, fullToken } = enrolledUser();
  const l = loginWithPassword(db, "mauro@zyntell.com.mx", PASS);
  assert.ok(l.ok);
  setMxNow("2026-12-05 10:11");
  assert.equal(getSession(db, l.token), null);
  setMxNow("2026-12-06 09:00");
  assert.ok(getSession(db, fullToken), "uso dentro de 24 h la mantiene viva");
  setMxNow("2026-12-07 09:30");
  assert.equal(getSession(db, fullToken), null);
  assert.equal(pruneSessions(db), 0);
});

test("invitación: crea a Cristo, caduca y no se reusa", () => {
  const { db, user } = enrolledUser();
  const inv = createInvite(db, "cristo@zyntell.com.mx", actorOf(user));
  assert.ok(inv.ok);
  assert.deepEqual(findInvite(db, inv.token), { email: "cristo@zyntell.com.mx" });
  const a = acceptInvite(db, inv.token, "Cristo", "Otra-Clave-Segura-99");
  assert.ok(a.ok);
  assert.equal(acceptInvite(db, inv.token, "Cristo", "Otra-Clave-Segura-99").ok, false);
  const inv2 = createInvite(db, "x@y.mx", actorOf(user));
  assert.ok(inv2.ok);
  setMxNow("2026-12-07 10:01");
  assert.equal(findInvite(db, inv2.token), null, "a las 48 h ya no sirve");
});

test("usuarios: desactivar cierra sus sesiones; reiniciar 2FA obliga a darlo de alta otra vez", () => {
  const { db, user } = enrolledUser();
  const inv = createInvite(db, "cristo@zyntell.com.mx", actorOf(user));
  assert.ok(inv.ok);
  const c = acceptInvite(db, inv.token, "Cristo", "Otra-Clave-Segura-99");
  assert.ok(c.ok);
  const l = loginWithPassword(db, "cristo@zyntell.com.mx", "Otra-Clave-Segura-99");
  assert.ok(l.ok);
  assert.equal(setUserDisabled(db, user, user.id, true).ok, false, "no a sí mismo");
  assert.ok(setUserDisabled(db, user, c.user.id, true).ok);
  assert.equal(getSession(db, l.token), null);
  assert.deepEqual(loginWithPassword(db, "cristo@zyntell.com.mx", "Otra-Clave-Segura-99"), { ok: false, error: "invalid" });
  assert.ok(setUserDisabled(db, user, c.user.id, false).ok);
  assert.ok(resetUserTotp(db, user, c.user.id).ok);
  const l2 = loginWithPassword(db, "cristo@zyntell.com.mx", "Otra-Clave-Segura-99");
  assert.ok(l2.ok && l2.needsEnrollment);
});

test("cambiar contraseña cierra las demás sesiones", () => {
  const { db, user, fullToken } = enrolledUser();
  const other = loginWithPassword(db, "mauro@zyntell.com.mx", PASS);
  assert.ok(other.ok);
  const s = getSession(db, fullToken)!;
  assert.equal(changePassword(db, user, "mala", "Nueva-Clave-Larga-2027", s.session.token_hash).ok, false);
  assert.ok(changePassword(db, getUser(db, user.id)!, PASS, "Nueva-Clave-Larga-2027", s.session.token_hash).ok);
  assert.equal(getSession(db, other.token), null);
  assert.ok(getSession(db, fullToken));
});
