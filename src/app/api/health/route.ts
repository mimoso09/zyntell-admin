/** GET /api/health — Para el chequeo de EasyPanel. No expone datos. */
import { connection } from "next/server";
import { getDb } from "@/lib/db";

export async function GET(): Promise<Response> {
  await connection();
  try {
    getDb().prepare("SELECT 1").get();
    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ ok: false }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
