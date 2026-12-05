/**
 * Límite de peticiones en memoria (una ventana fija por llave). Basta para un
 * solo proceso web; si algún día hay varios, cada uno cuenta por su lado.
 */
const buckets = new Map<string, { count: number; resetAt: number }>();
let lastSweep = 0;

export function hit(key: string, limit: number, windowMs: number, now: number = Date.now()): { ok: boolean; retryAfter: number } {
  if (now - lastSweep > 60_000) {
    for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
    lastSweep = now;
  }
  let b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    b = { count: 0, resetAt: now + windowMs };
    buckets.set(key, b);
  }
  b.count++;
  return { ok: b.count <= limit, retryAfter: Math.max(1, Math.ceil((b.resetAt - now) / 1000)) };
}

/** Cuenta sin sumar (para revisar bloqueos antes de hacer trabajo). */
export function blocked(key: string, limit: number, now: number = Date.now()): number {
  const b = buckets.get(key);
  return b && b.resetAt > now && b.count >= limit ? Math.ceil((b.resetAt - now) / 1000) : 0;
}

export function _resetRateLimits(): void {
  buckets.clear();
}

export function clientIp(headers: Headers): string {
  const xff = headers.get("x-forwarded-for");
  return ((xff ? xff.split(",")[0] : headers.get("x-real-ip")) ?? "").trim().slice(0, 64) || "desconocida";
}

/** Lee el cuerpo sin pasar de `max` bytes (aunque no venga Content-Length). */
export async function readLimited(req: Request, max: number): Promise<Buffer | "too_large"> {
  const len = Number(req.headers.get("content-length") ?? "0");
  if (len > max) return "too_large";
  if (!req.body) return Buffer.alloc(0);
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return "too_large";
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}
