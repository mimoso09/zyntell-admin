/**
 * POST /api/ingest — Aquí reportan los bots (latido cada minuto y conteos
 * del mes). Autenticación: `Authorization: Bearer zad_bot_…` (la llave que
 * se crea en el panel; en la base solo está su SHA-256).
 *
 * Solo acepta números y códigos (ver parseIngest): nunca datos de pacientes.
 */
import { getDb } from "@/lib/db";
import { applyIngest, botByToken, parseIngest } from "@/lib/bots";
import { blocked, clientIp, hit, readLimited } from "@/lib/server/rate-limit";

const MAX_BODY = 16 * 1024;
const BAD_TOKEN_LIMIT = 10; // por IP cada 10 min
const PER_BOT_LIMIT = 30; // por bot por minuto (late cada 60 s)

function json(status: number, body: object, extra: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store", ...extra } });
}

export async function POST(request: Request): Promise<Response> {
  const ip = clientIp(request.headers);
  const wait = blocked(`ingest-bad:${ip}`, BAD_TOKEN_LIMIT);
  if (wait) return json(429, { ok: false, error: "demasiados intentos" }, { "Retry-After": String(wait) });

  const auth = request.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  const bot = token ? botByToken(getDb(), token) : undefined;
  if (!bot) {
    hit(`ingest-bad:${ip}`, BAD_TOKEN_LIMIT, 10 * 60_000);
    return json(401, { ok: false, error: "llave inválida" }, { "WWW-Authenticate": "Bearer" });
  }

  const rate = hit(`ingest-bot:${bot.id}`, PER_BOT_LIMIT, 60_000);
  if (!rate.ok) return json(429, { ok: false, error: "demasiadas peticiones" }, { "Retry-After": String(rate.retryAfter) });

  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return json(415, { ok: false, error: "se espera application/json" });
  }
  const raw = await readLimited(request, MAX_BODY);
  if (raw === "too_large") return json(413, { ok: false, error: "cuerpo demasiado grande" });

  let body: unknown;
  try {
    body = raw.length ? JSON.parse(raw.toString("utf8")) : {};
  } catch {
    return json(400, { ok: false, error: "JSON inválido" });
  }
  const parsed = parseIngest(body);
  if (!parsed.ok) return json(400, { ok: false, error: parsed.error });

  applyIngest(getDb(), bot.id, parsed.value);
  return json(200, { ok: true, server_time: new Date().toISOString() });
}
