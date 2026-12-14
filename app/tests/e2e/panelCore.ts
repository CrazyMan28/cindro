/**
 * A scripted Core for the bot panel's screenshots (S08): a WebSocket on `/control/ws` that
 * answers Contract A calls from a table. The app's own connect is answered with what the
 * recorded cassette says a live jarvisd answered; the panel's reads are scripted with a bot to
 * show. (Not FakeCore: Playwright's Node has no `import.meta.env` for the app's link code.)
 */
import type { AddressInfo } from "node:net";
import { WebSocketServer } from "ws";
import { rawText } from "../contract/text";
import { readCassette } from "../fake-daemon/cassette";

type Obj = Record<string, unknown>;
type Handler = (params: Obj) => unknown;

export interface PanelCore {
  url: string;
  close(): Promise<void>;
}

async function serve(handlers: Map<string, Handler>): Promise<PanelCore> {
  const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await new Promise<void>((r) => wss.once("listening", () => { r(); }));
  wss.on("connection", (ws, req) => {
    const url = new URL(req.url ?? "/", "ws://127.0.0.1");
    if (url.pathname !== "/control/ws" || url.searchParams.get("token") !== TOKEN) {
      ws.close(1008, "unauthorized");
      return;
    }
    ws.on("message", (raw) => {
      const f = JSON.parse(rawText(raw)) as { id?: unknown; method?: unknown; params?: unknown };
      if (typeof f.id !== "number" || typeof f.method !== "string") return;
      const h = handlers.get(f.method);
      const params = (f.params && typeof f.params === "object" ? f.params : {}) as Obj;
      ws.send(JSON.stringify(h ? { v: 1, id: f.id, ok: true, result: h(params) } : { v: 1, id: f.id, ok: false, error: { code: "unknown_method", message: f.method } }));
    });
  });
  const { port } = wss.address() as AddressInfo;
  return {
    url: `ws://127.0.0.1:${String(port)}/control/ws`,
    close: () => new Promise<void>((r) => {
      for (const ws of wss.clients) ws.terminate();
      wss.close(() => { r(); });
    }),
  };
}

export const TOKEN = "panel-visual-placeholder-key";

/** method → the first result a live jarvisd gave it in the recorded connect. */
function recordedAnswers(): Map<string, unknown> {
  const sent = new Map<string, string>();
  const out = new Map<string, unknown>();
  for (const f of readCassette("app-chat-turn.json").frames) {
    const j = JSON.parse(f.text) as Obj;
    if (f.dir === "send" && typeof j.method === "string") sent.set(JSON.stringify(j.id), j.method);
    else if (j.ok === true && j.id !== undefined) {
      const m = sent.get(JSON.stringify(j.id));
      if (m && !out.has(m)) out.set(m, j.result);
    }
  }
  return out;
}

const BOTS: Obj[] = [
  { id: "exec", name: "Cindro", kind: "executive", standing_session_id: "s_exec", face: { body: "blob", colour: "#E8EAED", state: "idle" } },
  { id: "forge", name: "Forge", kind: "specialist", standing_session_id: "s_forge", identity: { personality: "Fixes builds" }, face: { body: "orb", colour: "#7FB3FF", state: "idle" } },
];

export async function startPanelCore(): Promise<PanelCore> {
  const table = new Map<string, Handler>();
  const c = { handle: (m: string, h: Handler) => { table.set(m, h); } };
  for (const [m, r] of recordedAnswers()) c.handle(m, () => r);
  c.handle("session.subscribe", (p) => ({ subscribed: p.session_ids }));
  c.handle("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
  c.handle("bots.list", () => ({ bots: BOTS }));
  c.handle("bots.standing", (p) => ({ bot_id: p.id, session_id: `s_${String(p.id)}` }));
  c.handle("session.history", (p) => ({ events: [], session: { id: p.session_id, model: "gpt-5.5", brain: "api", state: "idle" }, last_seq: -1 }));
  c.handle("ui.prefs.get", () => ({ boot: true, pins: [], rev: 1, detail: "simple" }));
  c.handle("jobs.list", () => ({ jobs: [] }));
  c.handle("agents.running", () => ({ agents: [] }));
  c.handle("bots.panel", (p) => ({
    bot: BOTS.find((b) => b.id === p.id) ?? { id: p.id },
    standing_session_id: `s_${String(p.id)}`,
    activity: { label: "Idle" },
    computer: { state: "awake", session_id: `s_${String(p.id)}` },
    tasks: [],
    library: { files: [], root: "", memories: 0, skills: [] },
    voice_brain: { provider: "codex", model: "gpt-5.5", voice: "" },
    suggestions: [
      { id: "msg-1", kind: "message", text: "Read last night's build log" },
      { id: "msg-2", kind: "message", text: "Tidy the release notes" },
    ],
  }));
  c.handle("action.list", () => ({
    actions: [
      { action_id: "a1", status: "executing", tool: "shell", label: "Run the tests", can_cancel: true, error: "", created_at: 3 },
      { action_id: "a2", status: "awaiting_approval", tool: "git", label: "Push to main", can_cancel: true, error: "", created_at: 2 },
      { action_id: "a3", status: "completed", tool: "read", label: "Read the CI log", can_cancel: false, error: "", created_at: 1 },
    ],
    metrics: {},
  }));
  c.handle("task.list", () => ({ tasks: [] }));
  c.handle("ledger.list", () => ({ holds: [] }));
  c.handle("memory.list", () => ({ memories: [] }));
  c.handle("notes.list", () => ({ notes: [], size: 0, max: 16000, version: "v" }));
  c.handle("workspace.list", (p) => ({ roots: [{ id: `primary-${String(p.bot)}`, name: "Forge", owner: p.bot, owner_access: "read_write" }] }));
  c.handle("workspace.manifest", () => ({ root: "/w", files: [], truncated: false, skipped: [] }));
  return serve(table);
}

export const fragFor = (d: PanelCore): string => new URLSearchParams({ core: d.url, key: TOKEN }).toString();
