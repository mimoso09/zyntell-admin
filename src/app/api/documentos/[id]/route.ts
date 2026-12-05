/**
 * GET /api/documentos/[id] — Entrega un documento de cliente solo con sesión
 * completa (contraseña + 2FA). PDF e imágenes se abren en el navegador; Word
 * y Excel se descargan. ?descargar=1 fuerza la descarga.
 */
import type { NextRequest } from "next/server";
import { getDb } from "@/lib/db";
import { getDocument, isInlineType } from "@/lib/documents";
import { getStorage } from "@/lib/storage";
import { currentSession } from "@/lib/server/session";

function contentDisposition(kind: "inline" | "attachment", filename: string): string {
  const ascii = filename.normalize("NFD").replace(/[^\x20-\x7e]/g, "").replace(/["\\]/g, "_") || "documento";
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  if (!(await currentSession())) return new Response("No autorizado", { status: 401, headers: { "Cache-Control": "no-store" } });
  const { id } = await params;
  if (!/^\d{1,10}$/.test(id)) return new Response("No encontrado", { status: 404 });
  const doc = getDocument(getDb(), Number(id));
  if (!doc) return new Response("No encontrado", { status: 404 });
  const body = await getStorage().get(doc.storage_key);
  if (!body) return new Response("El archivo no está en el almacenamiento", { status: 404 });

  const inline = isInlineType(doc.content_type) && request.nextUrl.searchParams.get("descargar") !== "1";
  const headers: Record<string, string> = {
    "Content-Type": doc.content_type,
    "Content-Length": String(body.length),
    "Content-Disposition": contentDisposition(inline ? "inline" : "attachment", doc.filename),
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
  };
  // Imágenes: en una caja de arena, sin scripts. (A los PDF no se les pone
  // porque el visor de Chrome no abre dentro de una caja de arena; el tipo ya
  // se verificó por sus primeros bytes al subirlo.)
  if (doc.content_type.startsWith("image/")) headers["Content-Security-Policy"] = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox";
  return new Response(new Uint8Array(body), { status: 200, headers });
}
