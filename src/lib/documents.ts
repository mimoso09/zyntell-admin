/**
 * documents.ts — Documentos por cliente: contrato, cotización, comprobantes de pago.
 *
 * Se acepta PDF, imágenes (PNG, JPG, WEBP) y Word/Excel (DOCX, XLSX), hasta
 * 10 MB. El tipo se decide por el contenido (primeros bytes), no por el nombre.
 */

import crypto from "crypto";
import type { DB } from "./db";
import { audit, type Actor } from "./audit";
import { getStorage } from "./storage";
import { nowIso } from "./time";

export const DOC_KINDS = ["contrato", "cotizacion", "comprobante", "otro"] as const;
export type DocKind = (typeof DOC_KINDS)[number];
export const DOC_KIND_LABEL: Record<DocKind, string> = { contrato: "Contrato", cotizacion: "Cotización", comprobante: "Comprobante de pago", otro: "Otro" };
export const MAX_DOC_BYTES = 10 * 1024 * 1024;

export interface DocumentRow {
  id: number;
  client_id: number;
  payment_id: number | null;
  kind: DocKind;
  title: string;
  filename: string;
  content_type: string;
  size_bytes: number;
  sha256: string;
  storage_key: string;
  uploaded_by: number | null;
  uploaded_at: string;
  deleted_at: string | null;
  uploaded_by_name: string | null;
}

interface Sniffed { ext: string; type: string; inline: boolean }

/** Detecta el tipo por los primeros bytes. null = no permitido. */
export function sniff(buf: Buffer, filename: string): Sniffed | null {
  const starts = (sig: number[], at = 0) => sig.every((b, i) => buf[at + i] === b);
  if (starts([0x25, 0x50, 0x44, 0x46, 0x2d])) return { ext: "pdf", type: "application/pdf", inline: true };
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { ext: "png", type: "image/png", inline: true };
  if (starts([0xff, 0xd8, 0xff])) return { ext: "jpg", type: "image/jpeg", inline: true };
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) return { ext: "webp", type: "image/webp", inline: true };
  if (starts([0x50, 0x4b, 0x03, 0x04])) {
    const lower = filename.toLowerCase();
    // Un ZIP: solo se acepta si es documento de Office por nombre y contenido.
    const head = buf.subarray(0, Math.min(buf.length, 64 * 1024)).toString("latin1");
    if (lower.endsWith(".docx") && head.includes("word/")) {
      return { ext: "docx", type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", inline: false };
    }
    if (lower.endsWith(".xlsx") && head.includes("xl/")) {
      return { ext: "xlsx", type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", inline: false };
    }
  }
  return null;
}

/** Nombre de archivo seguro para mostrar y descargar. */
export function safeFilename(name: string, ext: string): string {
  const base = name.normalize("NFKC").replace(/\.[^.]*$/, "").replace(/[^\p{L}\p{N} ._()-]+/gu, "").trim().slice(0, 80) || "documento";
  return `${base}.${ext}`;
}

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export async function uploadDocument(
  db: DB, actor: Actor, input: { clientId: number; kind: DocKind; title: string; filename: string; data: Buffer; paymentId?: number | null }
): Promise<Result<{ id: number }>> {
  const client = db.prepare("SELECT name FROM clients WHERE id = ?").get(input.clientId) as { name: string } | undefined;
  if (!client) return { ok: false, error: "Cliente no encontrado." };
  if (!DOC_KINDS.includes(input.kind)) return { ok: false, error: "Tipo de documento inválido." };
  if (input.data.length === 0) return { ok: false, error: "Elige un archivo." };
  if (input.data.length > MAX_DOC_BYTES) return { ok: false, error: "El archivo pasa de 10 MB." };
  const s = sniff(input.data, input.filename);
  if (!s) return { ok: false, error: "Formato no permitido. Sube PDF, imagen (PNG, JPG, WEBP), Word (DOCX) o Excel (XLSX)." };
  if (input.paymentId) {
    const p = db.prepare("SELECT 1 FROM payments WHERE id = ? AND client_id = ?").get(input.paymentId, input.clientId);
    if (!p) return { ok: false, error: "Ese pago no es de este cliente." };
  }
  const title = (input.title.trim() || input.filename).slice(0, 120);
  const key = `clientes/${input.clientId}/${crypto.randomUUID()}.${s.ext}`;
  await getStorage().put(key, input.data, s.type);
  const hash = crypto.createHash("sha256").update(input.data).digest("hex");
  const id = db.transaction(() => {
    const id = db.prepare(
      `INSERT INTO documents (client_id, payment_id, kind, title, filename, content_type, size_bytes, sha256, storage_key, uploaded_by, uploaded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(input.clientId, input.paymentId ?? null, input.kind, title, safeFilename(input.filename, s.ext), s.type, input.data.length, hash, key, actor.userId, nowIso())
      .lastInsertRowid as number;
    audit(db, actor, {
      action: "subir", entityType: "documento", entityId: id, clientId: input.clientId,
      summary: `Subió ${DOC_KIND_LABEL[input.kind].toLowerCase()} «${title}» de ${client.name} (${Math.max(1, Math.round(input.data.length / 1024))} KB)`,
    });
    return id;
  })();
  return { ok: true, id };
}

export function listDocuments(db: DB, clientId: number): DocumentRow[] {
  return db.prepare(
    `SELECT d.*, u.name AS uploaded_by_name FROM documents d LEFT JOIN users u ON u.id = d.uploaded_by
     WHERE d.client_id = ? AND d.deleted_at IS NULL ORDER BY d.uploaded_at DESC`
  ).all(clientId) as DocumentRow[];
}

export function getDocument(db: DB, id: number): DocumentRow | undefined {
  return db.prepare("SELECT d.*, NULL AS uploaded_by_name FROM documents d WHERE d.id = ? AND d.deleted_at IS NULL").get(id) as DocumentRow | undefined;
}

/** Archiva el documento (deja de verse; el archivo se conserva por si hay que recuperarlo). */
export function archiveDocument(db: DB, actor: Actor, id: number): Result {
  const d = getDocument(db, id);
  if (!d) return { ok: false, error: "Documento no encontrado." };
  db.transaction(() => {
    db.prepare("UPDATE documents SET deleted_at = ? WHERE id = ?").run(nowIso(), id);
    audit(db, actor, { action: "archivar", entityType: "documento", entityId: id, clientId: d.client_id, summary: `Archivó el documento «${d.title}»` });
  })();
  return { ok: true };
}

export function isInlineType(contentType: string): boolean {
  return contentType === "application/pdf" || contentType.startsWith("image/");
}
