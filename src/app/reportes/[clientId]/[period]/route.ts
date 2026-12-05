/**
 * GET /reportes/[clientId]/[period] — PDF del reporte mensual del cliente.
 * Requiere sesión completa. ?descargar=1 lo baja en vez de abrirlo.
 */
import type { NextRequest } from "next/server";
import { getDb } from "@/lib/db";
import { reportData, reportFilename } from "@/lib/report/data";
import { renderReportPdf } from "@/lib/report/pdf";
import { currentSession } from "@/lib/server/session";

export async function GET(request: NextRequest, { params }: { params: Promise<{ clientId: string; period: string }> }): Promise<Response> {
  if (!(await currentSession())) return new Response("No autorizado", { status: 401, headers: { "Cache-Control": "no-store" } });
  const { clientId, period } = await params;
  if (!/^\d{1,10}$/.test(clientId)) return new Response("No encontrado", { status: 404 });
  const data = reportData(getDb(), Number(clientId), period);
  if (!data) return new Response("No encontrado", { status: 404 });
  const pdf = await renderReportPdf(data);
  const name = reportFilename(data);
  const kind = request.nextUrl.searchParams.get("descargar") === "1" ? "attachment" : "inline";
  const ascii = name.normalize("NFD").replace(/[^\x20-\x7e]/g, "").replace(/["\\]/g, "_");
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
