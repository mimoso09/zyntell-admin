/**
 * storage.ts — Archivos (documentos de clientes y respaldos).
 *
 * - Producción: Cloudflare R2 (API compatible con S3), bucket privado.
 *   Variables: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET.
 * - Desarrollo y pruebas (o si faltan esas variables): carpeta DATA_DIR/files.
 *
 * Los archivos nunca se sirven directo: pasan por /api/documentos/[id], que
 * revisa la sesión.
 */

import fs from "fs";
import path from "path";
import { dataDir } from "./db";

export interface Storage {
  readonly kind: "r2" | "local";
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer | null>;
  delete(key: string): Promise<void>;
  list(prefix: string): Promise<{ key: string; size: number }[]>;
}

class LocalStorage implements Storage {
  readonly kind = "local" as const;
  constructor(private root: string) {}
  private file(key: string): string {
    if (!/^[a-z0-9][a-z0-9/_.-]{0,200}$/i.test(key) || key.includes("..")) throw new Error("Clave de archivo inválida");
    return path.join(this.root, key);
  }
  async put(key: string, body: Buffer): Promise<void> {
    const f = this.file(key);
    await fs.promises.mkdir(path.dirname(f), { recursive: true });
    await fs.promises.writeFile(f, body);
  }
  async get(key: string): Promise<Buffer | null> {
    try { return await fs.promises.readFile(this.file(key)); } catch { return null; }
  }
  async delete(key: string): Promise<void> {
    await fs.promises.rm(this.file(key), { force: true });
  }
  async list(prefix: string): Promise<{ key: string; size: number }[]> {
    const dir = this.file(prefix.replace(/\/$/, "") || ".");
    try {
      const names = await fs.promises.readdir(dir);
      return Promise.all(names.map(async (n) => ({ key: `${prefix.replace(/\/$/, "")}/${n}`, size: (await fs.promises.stat(path.join(dir, n))).size })));
    } catch { return []; }
  }
}

class R2Storage implements Storage {
  readonly kind = "r2" as const;
  // Carga perezosa: el SDK de S3 solo se importa si de verdad se usa R2.
  private clientP: Promise<import("@aws-sdk/client-s3").S3Client> | null = null;
  constructor(private cfg: { accountId: string; accessKeyId: string; secretAccessKey: string; bucket: string }) {}
  private async client() {
    if (!this.clientP) {
      this.clientP = import("@aws-sdk/client-s3").then(({ S3Client }) => new S3Client({
        region: "auto",
        endpoint: `https://${this.cfg.accountId}.r2.cloudflarestorage.com`,
        credentials: { accessKeyId: this.cfg.accessKeyId, secretAccessKey: this.cfg.secretAccessKey },
      }));
    }
    return this.clientP;
  }
  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    const { PutObjectCommand } = await import("@aws-sdk/client-s3");
    await (await this.client()).send(new PutObjectCommand({ Bucket: this.cfg.bucket, Key: key, Body: body, ContentType: contentType }));
  }
  async get(key: string): Promise<Buffer | null> {
    const { GetObjectCommand, NoSuchKey } = await import("@aws-sdk/client-s3");
    try {
      const r = await (await this.client()).send(new GetObjectCommand({ Bucket: this.cfg.bucket, Key: key }));
      return r.Body ? Buffer.from(await r.Body.transformToByteArray()) : null;
    } catch (e) {
      if (e instanceof NoSuchKey) return null;
      throw e;
    }
  }
  async delete(key: string): Promise<void> {
    const { DeleteObjectCommand } = await import("@aws-sdk/client-s3");
    await (await this.client()).send(new DeleteObjectCommand({ Bucket: this.cfg.bucket, Key: key }));
  }
  async list(prefix: string): Promise<{ key: string; size: number }[]> {
    const { ListObjectsV2Command } = await import("@aws-sdk/client-s3");
    const out: { key: string; size: number }[] = [];
    let token: string | undefined;
    do {
      const r = await (await this.client()).send(new ListObjectsV2Command({ Bucket: this.cfg.bucket, Prefix: prefix, ContinuationToken: token }));
      for (const o of r.Contents ?? []) if (o.Key) out.push({ key: o.Key, size: o.Size ?? 0 });
      token = r.IsTruncated ? r.NextContinuationToken : undefined;
    } while (token);
    return out;
  }
}

let cached: Storage | null = null;

export function getStorage(env: Record<string, string | undefined> = process.env): Storage {
  if (cached) return cached;
  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET } = env;
  if (R2_ACCOUNT_ID && R2_ACCESS_KEY_ID && R2_SECRET_ACCESS_KEY && R2_BUCKET) {
    cached = new R2Storage({ accountId: R2_ACCOUNT_ID, accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY, bucket: R2_BUCKET });
  } else {
    cached = new LocalStorage(path.join(dataDir(), "files"));
  }
  return cached;
}

/** @internal Solo pruebas. */
export function _setStorageForTest(s: Storage | null): void {
  cached = s;
}

export function localStorageAt(root: string): Storage {
  return new LocalStorage(root);
}
