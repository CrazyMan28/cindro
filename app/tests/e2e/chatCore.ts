/**
 * A scripted Core for the chat's browser specs (S04): a small WebSocket server speaking Contract A
 * on `/control/ws` (like tests/contract/fakeDaemon, without app code, which Playwright's Node
 * side can't load), answering the calls the app makes on `/team/<bot>` the way the component
 * tests' FakeCore does. Every row carries fixed timestamps, so screenshots are stable.
 */
import type { AddressInfo } from "node:net";
import type { Page } from "@playwright/test";
import WebSocket, { WebSocketServer } from "ws";
import { rawText } from "../contract/text";

type Obj = Record<string, unknown>;
export interface Row { seq: number; ts: number; ev: Obj }

export const TOKEN = "chat-e2e-key";

const BOTS: Obj[] = [
  { id: "exec", name: "Cindro", kind: "executive", standing_session_id: "s_exec", face: { body: "blob", colour: "#E8EAED", state: "idle" } },
  { id: "forge", name: "Forge", kind: "specialist", standing_session_id: "s_forge", face: { body: "orb", colour: "#7FB3FF", state: "idle" } },
];

/** Fixed timestamps: row n is at 1 s × n past a fixed epoch. */
const T0 = 1_765_000_000_000;
export const at = (n: number) => T0 + n * 1_000;

export const msg = (seq: number, role: string, text: string, extra: Obj = {}): Row => ({ seq, ts: at(seq), ev: { kind: "message", role, text, ...extra } });

export interface ChatCoreOpts {
  events?: Record<string, Row[]>;
  prefs?: Obj;
  session?: Obj;
  /** Answer every row whatever the limit (a chat already held whole). */
  unpaged?: boolean;
}

type Handler = (params: Obj) => unknown;

/** The few FakeCore powers the specs use. */
export interface MiniCore {
  handle(method: string, fn: Handler): void;
  emit(event: string, data: unknown): void;
  /** The params of every call of `method`, in order. */
  seen(method: string): Obj[];
  /** Cuts every connection, as if Core restarted. */
  drop(): void;
}

export interface ChatCore {
  core: MiniCore;
  /** Adds a row to a session's log and pushes it live. */
  push(sid: string, ev: Obj, opts?: { silent?: boolean }): Row;
  /** The app's URL fragment for this Core. */
  fragment(): string;
  close(): Promise<void>;
}

async function startMiniCore(): Promise<{ core: MiniCore; url: string; close: () => Promise<void> }> {
  const handlers = new Map<string, Handler>();
  const calls = new Map<string, Obj[]>();
  const clients = new Set<WebSocket>();
  const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await new Promise<void>((r) => wss.once("listening", () => { r(); }));
  const send = (ws: WebSocket, frame: unknown) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(frame));
  };
  wss.on("connection", (ws, req) => {
    const url = new URL(req.url ?? "/", "ws://127.0.0.1");
    if (url.pathname !== "/control/ws" || url.searchParams.get("token") !== TOKEN) {
      ws.close(1008, "unauthorized");
      return;
    }
    clients.add(ws);
    ws.on("close", () => clients.delete(ws));
    ws.on("message", (raw) => {
      const f = JSON.parse(rawText(raw)) as { id?: number; method?: string; params?: Obj };
      if (typeof f.id !== "number" || typeof f.method !== "string") return;
      const params = f.params ?? {};
      calls.set(f.method, [...(calls.get(f.method) ?? []), params]);
      const h = handlers.get(f.method);
      const result = h ? h(params) : undefined;
      if (!h) send(ws, { v: 1, id: f.id, ok: false, error: { code: "unknown_method", message: f.method } });
      else send(ws, { v: 1, id: f.id, ok: true, result });
    });
  });
  const core: MiniCore = {
    handle: (m, fn) => { handlers.set(m, fn); },
    emit: (event, data) => { for (const ws of clients) send(ws, { v: 1, event, data }); },
    seen: (m) => calls.get(m) ?? [],
    drop: () => {
      for (const ws of clients) ws.terminate();
      clients.clear();
    },
  };
  const { port } = wss.address() as AddressInfo;
  return {
    core,
    url: `ws://127.0.0.1:${String(port)}/control/ws`,
    close: () => new Promise<void>((r) => {
      for (const ws of wss.clients) ws.terminate();
      wss.close(() => { r(); });
    }),
  };
}

export async function startChatCore(opts: ChatCoreOpts = {}): Promise<ChatCore> {
  const mini = await startMiniCore();
  const c = mini.core;
  const logs: Record<string, Row[]> = { ...opts.events };
  let prefs: Obj = { boot: true, pins: [], rev: 1, detail: "simple", motion: "full", ...opts.prefs };
  c.handle("ping", () => ({ pong: true }));
  c.handle("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
  c.handle("bots.list", () => ({ bots: BOTS }));
  c.handle("bots.standing", (p) => ({ bot_id: p.id, session_id: `s_${String(p.id)}` }));
  c.handle("bots.panel", (p) => ({ bot: { id: p.id }, tasks: [] }));
  // The bot panel beside the chat (S08) reads its action history.
  c.handle("action.list", () => ({ actions: [], metrics: {} }));
  c.handle("jobs.list", () => ({ jobs: [] }));
  c.handle("approval.pending", () => ({ approvals: [] }));
  c.handle("question.list", () => ({ questions: [] }));
  c.handle("phone.calls.list", () => ({ live: [] }));
  c.handle("agents.running", () => ({ agents: [] }));
  c.handle("devices.overview", () => ({ devices: [] }));
  c.handle("mode.get_active", () => ({ mode: "normal" }));
  c.handle("schedule.list", () => ({ schedules: [] }));
  c.handle("checkin.list", () => ({ checkins: [] }));
  c.handle("onboarding.get", () => ({ done: true, objectives: {} }));
  c.handle("ui.prefs.get", () => prefs);
  c.handle("ui.prefs.set", (p) => {
    const screens = { ...(prefs.screens as Obj | undefined), ...(p.screens as Obj | undefined) };
    prefs = { ...prefs, ...p, screens, rev: Number(prefs.rev) + 1 };
    return prefs;
  });
  c.handle("session.history", (p) => {
    const sid = String(p.session_id);
    const all = logs[sid] ?? [];
    const before = typeof p.before_seq === "number" ? p.before_seq : Infinity;
    const older = all.filter((r) => r.seq < before);
    const page = opts.unpaged ? older : older.slice(-Number(p.limit ?? 60));
    return {
      events: page,
      session: { id: sid, model: "big-model", brain: "api", state: "idle", ...opts.session },
      has_more: page.length < older.length,
      last_seq: all.at(-1)?.seq ?? -1,
    };
  });
  // Like jarvisd: a watch with since_seq replays what came after it, then says so.
  c.handle("session.subscribe", (p) => {
    const since = (p.since_seq ?? {}) as Record<string, number>;
    queueMicrotask(() => {
      for (const [sid, from] of Object.entries(since)) {
        const replay = (logs[sid] ?? []).filter((r) => r.seq > from);
        for (const r of replay) c.emit("session.event", { session_id: sid, ...r });
        c.emit("session.replayed", { session_id: sid, last_seq: logs[sid]?.at(-1)?.seq ?? -1 });
      }
    });
    return { subscribed: p.session_ids };
  });
  c.handle("session.cancel", () => ({ ok: true }));
  c.handle("session.send", (p) => ({ ok: true, request_id: p.request_id }));
  c.handle("attachment.get", () => ({ mime: "image/png", b64: PIXEL }));
  return {
    core: c,
    push(sid, ev, o = {}) {
      const log = (logs[sid] ??= []);
      const seq = (log.at(-1)?.seq ?? -1) + 1;
      const row = { seq, ts: at(seq), ev };
      log.push(row);
      if (!o.silent) c.emit("session.event", { session_id: sid, ...row });
      return row;
    },
    fragment: () => new URLSearchParams({ core: mini.url, key: TOKEN }).toString(),
    close: mini.close,
  };
}

/** A 4×3 PNG in the warm paper colour (an attachment's picture). */
const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAEUlEQVR4nGN4cecEHDHg5AAAVb0ekZ3Q/d0AAAAASUVORK5CYII=";

/** The thread's log for a bot. */
export const thread = (page: Page, name: string) => page.getByRole("log", { name: `Chat with ${name}` });

/** The top of an element relative to the thread's top, in px. */
export async function topIn(page: Page, name: string, text: string): Promise<number> {
  return thread(page, name).evaluate((log, t) => {
    const el = [...log.querySelectorAll("article")].find((a) => a.textContent.includes(t));
    if (!el) throw new Error(`no article with ${t}`);
    return el.getBoundingClientRect().top - log.getBoundingClientRect().top;
  }, text);
}

/** The text of the message at the thread's top edge (the one you are reading, maybe part way in). */
export async function atTop(page: Page, name: string): Promise<string> {
  return thread(page, name).evaluate((log) => {
    const top = log.getBoundingClientRect().top;
    const first = [...log.querySelectorAll("article")]
      .filter((a) => a.getBoundingClientRect().bottom > top + 1)
      .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0];
    return first?.querySelector("div")?.textContent ?? "";
  });
}
