import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import { gunzipSync } from "zlib";
import Database from "better-sqlite3";
import { ACTOR, freshDb, makeClient, setMxNow } from "./helpers";
import { openDb } from "../src/lib/db";
import { applyIngest, createBot, parseIngest } from "../src/lib/bots";
import { reportData, reportFilename } from "../src/lib/report/data";
import { renderReportPdf } from "../src/lib/report/pdf";
import { backupNow, BACKUP_KEEP } from "../src/lib/backup";
import { localStorageAt } from "../src/lib/storage";
import { _resetRateLimits, blocked, hit, readLimited } from "../src/lib/server/rate-limit";

function report(db: ReturnType<typeof freshDb>, botId: number, period: string, conversations: number) {
  const p = parseIngest({ usage: { period, conversations, appointments_created: 10, ai_cost_usd_micros: 5_000_000, errors: 3 } });
  assert.ok(p.ok);
  applyIngest(db, botId, p.value);
}

test("reporte: uso del mes, historial de 6 meses, excedente y nada de costos internos", async () => {
  const db = freshDb();
  const id = makeClient(db, { name: "Clínica / Prueba" });
  const bot = createBot(db, ACTOR, id, "Bot");
  assert.ok(bot.ok);
  setMxNow("2026-11-20");
  report(db, bot.id, "2026-11", 1_140);
  setMxNow("2026-12-05");
  report(db, bot.id, "2026-12", 210);

  const nov = reportData(db, id, "2026-11")!;
  assert.equal(nov.usage.conversations, 1_140);
  assert.equal(nov.inProgress, false);
  assert.equal(nov.history.length, 6);
  assert.deepEqual(nov.history.map((h) => h.period), ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]);
  assert.equal(nov.overage?.extra, 140);
  assert.equal(nov.overage?.blocks, 2);
  assert.equal(nov.overage?.amountCents, 20_000);
  assert.ok(!("ai_cost_usd_micros" in nov.usage) && !("errors" in nov.usage), "el cliente no ve costos ni errores");

  const dic = reportData(db, id, "2026-12")!;
  assert.equal(dic.inProgress, true);
  assert.equal(dic.overage?.extra, 0);
  assert.equal(reportData(db, id, "2027-01"), null, "mes futuro");
  assert.equal(reportData(db, id, "2026-13"), null);
  assert.equal(reportData(db, 999, "2026-11"), null);
  assert.equal(reportData(db, id, "2026-05")!.hasData, false);
  assert.equal(reportFilename(nov), "Reporte Zyntell - Clínica Prueba - 2026-11.pdf");

  const pdf = await renderReportPdf(nov);
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  assert.ok(pdf.length > 5_000);
});

test("respaldo: copia legible, comprimida, y solo se guardan los últimos 30", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zad-test-"));
  try {
    const db = openDb(path.join(dir, "panel.db"));
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('companyName', 'Prueba respaldo', '2026-12-05T09:00:00Z')").run();
    const storage = localStorageAt(path.join(dir, "files"));
    for (let i = 1; i <= BACKUP_KEEP + 2; i++) {
      await storage.put(`backups/zyntell-admin-2026-10-${String(i).padStart(2, "0")}-0300.db.gz`, Buffer.from("x"), "application/gzip");
    }
    setMxNow("2026-12-05 03:00");
    const r = await backupNow(db, storage, "2026-12-05");
    const keys = (await storage.list("backups/")).map((o) => o.key).sort();
    assert.equal(keys.length, BACKUP_KEEP);
    assert.equal(keys.at(-1), r.key);
    assert.ok(!keys.includes("backups/zyntell-admin-2026-10-01-0300.db.gz"), "borra los más viejos");

    const restored = path.join(dir, "restaurada.db");
    fs.writeFileSync(restored, gunzipSync((await storage.get(r.key))!));
    const copy = new Database(restored, { readonly: true });
    assert.equal((copy.prepare("SELECT value FROM settings WHERE key = 'companyName'").get() as { value: string }).value, "Prueba respaldo");
    copy.close();
    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("límites: ventana por llave y bloqueo tras varios intentos", () => {
  _resetRateLimits();
  const t0 = 1_000_000;
  for (let i = 0; i < 3; i++) assert.equal(hit("k", 3, 60_000, t0).ok, true);
  assert.equal(hit("k", 3, 60_000, t0).ok, false);
  assert.ok(blocked("k", 3, t0) > 0);
  assert.equal(blocked("k", 3, t0 + 60_001), 0, "se libera al pasar la ventana");
  assert.equal(hit("k", 3, 60_000, t0 + 60_001).ok, true);
});

test("cuerpo: se corta si pasa del tamaño, aunque no traiga Content-Length", async () => {
  const small = new Request("http://x/api/ingest", { method: "POST", body: "{\"status\":\"ok\"}" });
  assert.equal(((await readLimited(small, 100)) as Buffer).toString(), "{\"status\":\"ok\"}");
  const big = new Request("http://x/api/ingest", { method: "POST", body: "a".repeat(200), headers: { "content-length": "200" } });
  assert.equal(await readLimited(big, 100), "too_large");
  const stream = new ReadableStream<Uint8Array>({
    start(c) { for (let i = 0; i < 5; i++) c.enqueue(new Uint8Array(50)); c.close(); },
  });
  const chunked = new Request("http://x/api/ingest", { method: "POST", body: stream, duplex: "half" } as RequestInit);
  assert.equal(await readLimited(chunked, 100), "too_large");
});
