/**
 * telegram-inbox.ts — Recibe los mensajes que le mandan al bot de Telegram y
 * los contesta con secretary.ts. Lo corre el proceso de tareas.
 *
 * A quién le contesta: a los que están en el chat de los avisos
 * (TELEGRAM_CHAT_ID), ahí mismo o en privado. A los demás los ignora. Sacar a
 * alguien del grupo le quita el acceso al momento.
 *
 * Nunca escribe en el log la llave ni lo que se pregunta o se contesta.
 */
import type { DB } from "./db";
import type { TelegramConfig } from "./alerts";
import { askProblem, COMMANDS, runCommand, type Ask, type Turn } from "./secretary";
import { nowMs } from "./time";

export interface TgMessage {
  message_id: number;
  date: number;
  chat: { id: number; type: string };
  from?: { id: number; is_bot?: boolean };
  text?: string;
  reply_to_message?: { from?: { id: number }; text?: string };
}
interface TgUpdate { update_id: number; message?: TgMessage }

/** Llama a un método de Telegram y devuelve su `result`. Lanza TelegramError si lo rechaza. */
export type TelegramApi = (method: string, body?: object, opts?: { signal?: AbortSignal; timeoutMs?: number }) => Promise<unknown>;

export class TelegramError extends Error {
  constructor(readonly status: number, description: string) {
    super(`HTTP ${status}${description ? `: ${description.slice(0, 120)}` : ""}`);
    this.name = "TelegramError";
  }
}

export function telegramApi(token: string): TelegramApi {
  return async (method, body = {}, { signal, timeoutMs = 15_000 } = {}) => {
    const timeout = AbortSignal.timeout(timeoutMs);
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: unknown; description?: string };
    if (!data.ok) throw new TelegramError(res.status, data.description ?? "");
    return data.result;
  };
}

const set = (words: string) => new Set(words.split(" "));
const isWord = (token: string | undefined) => /^[\p{L}\p{N}]/u.test(token ?? "");
/** Minúsculas y sin acentos, para comparar. */
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Justo antes del nombre: hablan DE él («a don Claudio», «el buen Claudio»). */
const ABOUT = set("a al de del el ella ese este con sin para por y o e que como segun es son era fue tu su le lo");
/** Tratamientos que van pegados al nombre. */
const TITLE = set("don dona mi buen pobre");
const GREETING = set("ey hey eh ei epa oy oye oiga oigan hola ola buenas buenos buen dia dias tardes noches que onda rollo tal paso pasa hubo quiubo quihubo a ver dime digame gracias ok va sale orale andale bueno saludos compa jefe wey we guey perdon disculpa");

/**
 * ¿El mensaje va dirigido al bot? Sus nombres son el que tiene en Telegram
 * («DON CLAUDIO 🗽» → «Claudio») y «Zyntell». Lo es si:
 *  - empieza con el nombre, solo o después de un saludo;
 *  - el nombre va casi al principio y le sigue una pausa («ándale pues Claudio, …»);
 *  - termina con «, nombre»; o
 *  - es una pregunta que lo nombra («¿cuánto debemos Claudio?»).
 * No cuenta si antes del nombre va una palabra de ABOUT.
 */
export function calledByName(text: string, telegramName: string): boolean {
  const name = plain(telegramName).match(/[\p{L}\p{N}]+/gu) ?? [];
  const long = name.filter((w) => w.length >= 4);
  const names = new Set([...(long.length ? long : name.slice(-1)), "zyntell", "zyntel", "zintell", "zintel"]);
  const tokens: string[] = plain(text).match(/[\p{L}\p{N}]+(?:[.@_-][\p{L}\p{N}]+)*|[^\s\p{L}\p{N}]/gu) ?? [];
  return tokens.some((token, at) => {
    if (!names.has(token)) return false;
    let i = at - 1;
    while (TITLE.has(tokens[i])) i--;
    if (ABOUT.has(tokens[i])) return false;
    const before = tokens.slice(0, i + 1).filter(isWord);
    return before.every((w) => GREETING.has(w.replace(/(.)\1+$/u, "$1")))
      || (before.length <= 3 && /^[,:;¿!]$/.test(tokens[at + 1] ?? ""))
      || (tokens[i] === "," && !tokens.slice(at + 1).some(isWord))
      || tokens.includes("?");
  });
}

const NAME_MS = 10 * 60_000; // cada cuánto revisa si le cambiaron el nombre
const POLL_SECONDS = 50;
const MAX_AGE_SECONDS = 60 * 60; // si estuvo apagado más de esto, ya no contesta lo viejo
const MAX_TURNS = 5;
const MEMORY_MS = 30 * 60_000;
const MAX_CHARS = 4000; // Telegram acepta 4096

/** Parte un texto largo en mensajes, de preferencia al final de un renglón. */
export function splitText(text: string): string[] {
  const parts: string[] = [];
  let rest = text;
  while (rest.length > MAX_CHARS) {
    const nl = rest.lastIndexOf("\n", MAX_CHARS);
    const cut = nl > 0 ? nl : MAX_CHARS;
    parts.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\n/, "");
  }
  return [...parts, rest];
}

export interface InboxDeps {
  db: DB;
  cfg: TelegramConfig;
  api: TelegramApi;
  /** null si falta ANTHROPIC_API_KEY: solo funcionan los comandos. */
  ask: Ask | null;
  log: (msg: string) => void;
  signal?: AbortSignal;
}

export class TelegramInbox {
  private me: { id: number; username: string; first_name: string } | null = null;
  private meAt = 0;
  private memory = new Map<number, { at: number; turns: Turn[] }>();

  constructor(private deps: InboxDeps) {}

  /**
   * ¿Está en el chat de los avisos? Se pregunta cada vez; si Telegram no lo
   * confirma, no. Telegram solo garantiza esta consulta si el bot es
   * administrador: cuando la rechaza, el log dice por qué.
   */
  private async allowed(m: TgMessage): Promise<boolean> {
    const { cfg, api, log, signal } = this.deps;
    if (String(m.chat.id) === cfg.chatId) return true;
    if (m.chat.type !== "private" || !m.from) return false;
    try {
      const r = (await api("getChatMember", { chat_id: cfg.chatId, user_id: m.from.id }, { signal })) as { status?: string; is_member?: boolean };
      return ["creator", "administrator", "member"].includes(r.status ?? "") || (r.status === "restricted" && r.is_member === true);
    } catch (e) {
      log(`telegram: no se pudo confirmar quién escribe en privado (${e instanceof TelegramError ? e.message : e instanceof Error ? e.name : "desconocido"})`);
      return false;
    }
  }

  private async reply(m: TgMessage, text: string, extra: object = {}): Promise<void> {
    for (const part of splitText(text)) {
      await this.deps.api("sendMessage", {
        chat_id: m.chat.id, text: part, link_preview_options: { is_disabled: true },
        ...(m.chat.type === "private" ? {} : { reply_parameters: { message_id: m.message_id, allow_sending_without_reply: true } }),
        ...extra,
      }, { signal: this.deps.signal });
    }
  }

  private async whoAmI(): Promise<{ id: number; username: string; first_name: string }> {
    if (!this.me || nowMs() - this.meAt > NAME_MS) {
      this.me = (await this.deps.api("getMe", {}, { signal: this.deps.signal })) as { id: number; username: string; first_name: string };
      this.meAt = nowMs();
    }
    return this.me;
  }

  async handle(m: TgMessage): Promise<void> {
    const { db, ask, api, log, signal } = this.deps;
    const me = await this.whoAmI();
    if (!m.from || m.from.is_bot || nowMs() / 1000 - m.date > MAX_AGE_SECONDS) return;

    const mention = new RegExp(`@${me.username}\\b`, "gi");
    const raw = m.text ?? "";
    const command = /^\/(\w+)(?:@(\w+))?\s*/.exec(raw);
    if (command?.[2] && command[2].toLowerCase() !== me.username.toLowerCase()) return; // es para otro bot
    const answersMe = m.reply_to_message?.from?.id === me.id;
    // En un grupo solo contesta si le hablan a él; lo demás se descarta aquí, sin guardarlo.
    if (m.chat.type !== "private" && !command && !answersMe && !calledByName(raw, me.first_name) && raw.search(mention) < 0) return;
    if (!(await this.allowed(m))) {
      log("telegram: mensaje ignorado (no está en el chat de los avisos)");
      return;
    }

    if (!m.text) return this.reply(m, "Patrón, por ahora solo leo texto.");
    const name = command?.[1].toLowerCase();
    if (name && name !== "pregunta") return this.reply(m, runCommand(db, name, me.first_name) ?? "No conozco ese comando. Usa /ayuda.");
    const question = raw.slice(command?.[0].length ?? 0).replace(mention, "").trim();
    if (!question) return this.reply(m, "¡Qué rollo, patrón! ¿Qué quieres saber? Contéstame a este mensaje.", { reply_markup: { force_reply: true, selective: true } });
    if (!ask) return this.reply(m, "Para preguntas falta poner ANTHROPIC_API_KEY en EasyPanel. Estos sí funcionan: /uso, /cobros, /deben y /bots.");

    await api("sendChatAction", { chat_id: m.chat.id, action: "typing" }, { signal }).catch(() => undefined);
    const past = this.memory.get(m.chat.id);
    const turns = past && nowMs() - past.at < MEMORY_MS ? past.turns : [];
    // Al contestar a un aviso, el aviso dice de quién se habla.
    const quoted = answersMe ? m.reply_to_message?.text?.slice(0, 1000) : undefined;
    const content = quoted ? `Sobre este mensaje tuyo:\n«${quoted}»\n\n${question}` : question;
    let answer: string;
    try {
      answer = await ask(content, turns, { signal, botName: me.first_name });
    } catch (e) {
      if (signal?.aborted) throw e;
      log(`secretaria: la IA no contestó (${e instanceof Error ? e.constructor.name : "error"}${(e as { status?: number })?.status ? ` ${(e as { status: number }).status}` : ""})`);
      return this.reply(m, `${askProblem(e)}\nEstos sí funcionan: /uso, /cobros, /deben y /bots.`);
    }
    this.memory.set(m.chat.id, { at: nowMs(), turns: [...turns, { role: "user" as const, content }, { role: "assistant" as const, content: answer }].slice(-2 * MAX_TURNS) });
    await this.reply(m, answer);
  }

  /** Escucha hasta que se cancele `signal`. Nunca lanza. */
  async run(): Promise<void> {
    const { api, log, signal } = this.deps;
    let offset = 0;
    let menu = false;
    let failure = "";
    let wait = 0;
    while (!signal?.aborted) {
      try {
        menu ||= await api("setMyCommands", { commands: COMMANDS }, { signal }).then(() => true, () => false);
        const updates = (await api("getUpdates", { offset, timeout: POLL_SECONDS, allowed_updates: ["message"] }, { signal, timeoutMs: (POLL_SECONDS + 15) * 1000 })) as TgUpdate[];
        if (failure) log("telegram: recepción restablecida");
        failure = "";
        wait = 0;
        for (const u of updates) {
          offset = u.update_id + 1;
          if (!u.message) continue;
          try {
            await this.handle(u.message);
          } catch (e) {
            if (signal?.aborted) return;
            log(`ERROR al contestar en telegram: ${e instanceof TelegramError ? e.message : e instanceof Error ? e.name : "desconocido"}`);
          }
        }
      } catch (e) {
        if (signal?.aborted) return;
        // Al redesplegar puede haber dos procesos escuchando un momento (409): se reintenta.
        const what = e instanceof TelegramError ? e.message : e instanceof Error ? e.name : "desconocido";
        if (what !== failure) log(`ERROR al recibir de telegram: ${what}. Se sigue intentando.`);
        failure = what;
        wait = Math.min(wait ? wait * 2 : 5_000, 60_000);
        await new Promise<void>((done) => {
          const t = setTimeout(done, wait);
          signal?.addEventListener("abort", () => { clearTimeout(t); done(); }, { once: true });
        });
      }
    }
  }
}
