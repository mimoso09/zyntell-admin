/**
 * Arranca el panel (Next.js) y el proceso de tareas en el mismo contenedor.
 * Si uno de los dos se cae, detiene al otro y sale con error para que
 * EasyPanel reinicie el servicio. Al recibir SIGTERM los detiene en orden.
 */
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const PROCS = [
  { name: "WEB", cmd: "node_modules/.bin/next", args: ["start"] },
  { name: "WORKER", cmd: "node_modules/.bin/tsx", args: ["scripts/worker.ts"] },
];

let stopping = false;
let exitCode = 0;
const running = new Set();

function pipe(stream, name, out) {
  createInterface({ input: stream }).on("line", (line) => out.write(`[${name}] ${line}\n`));
}

function shutdown(code) {
  if (stopping) return;
  stopping = true;
  exitCode = code;
  for (const c of running) c.kill("SIGTERM");
  // Si algo no termina a tiempo, sale de todos modos.
  setTimeout(() => {
    for (const c of running) c.kill("SIGKILL");
    process.exit(exitCode || 1);
  }, 15_000).unref();
}

for (const p of PROCS) {
  const child = spawn(p.cmd, p.args, { stdio: ["ignore", "pipe", "pipe"], env: process.env });
  running.add(child);
  pipe(child.stdout, p.name, process.stdout);
  pipe(child.stderr, p.name, process.stderr);
  child.on("error", (e) => {
    console.error(`[${p.name}] no arrancó: ${e.message}`);
    running.delete(child);
    shutdown(1);
  });
  child.on("exit", (code, signal) => {
    running.delete(child);
    if (!stopping) {
      console.error(`[${p.name}] terminó (${signal ?? `código ${code}`}); deteniendo todo`);
      shutdown(code || 1);
    }
    if (running.size === 0) process.exit(exitCode);
  });
}

process.on("SIGTERM", () => shutdown(0));
process.on("SIGINT", () => shutdown(0));
