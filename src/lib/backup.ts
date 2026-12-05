/**
 * Respaldo diario de la base: copia consistente (API de respaldo de SQLite),
 * comprimida con gzip, a `backups/` del almacenamiento (R2 en producción).
 * Se guardan los últimos 30.
 */
import fs from "fs";
import os from "os";
import path from "path";
import { gzipSync } from "zlib";
import type { DB } from "./db";
import type { Storage } from "./storage";
import { nowIso, todayMx } from "./time";

export const BACKUP_PREFIX = "backups/";
export const BACKUP_KEEP = 30;

export async function backupNow(db: DB, storage: Storage, today: string = todayMx()): Promise<{ key: string; bytes: number }> {
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "zad-bk-")), "copia.db");
  try {
    await db.backup(tmp);
    const gz = gzipSync(fs.readFileSync(tmp), { level: 9 });
    const stamp = nowIso().slice(11, 16).replace(":", "");
    const key = `${BACKUP_PREFIX}zyntell-admin-${today}-${stamp}.db.gz`;
    await storage.put(key, gz, "application/gzip");
    // Conserva los más recientes (el nombre lleva la fecha, así el orden alfabético es el cronológico).
    const all = (await storage.list(BACKUP_PREFIX)).map((o) => o.key).filter((k) => k.endsWith(".db.gz")).sort();
    for (const old of all.slice(0, Math.max(0, all.length - BACKUP_KEEP))) await storage.delete(old);
    return { key, bytes: gz.length };
  } finally {
    fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
  }
}
