/**
 * A scripted Core for the composer's browser specs (S05 fixes), on Playwright's routeWebSocket:
 * the page's own socket is answered in the test, so the built app runs against Core's real
 * frame shapes (the same handlers as tests/setup/chatCore.ts) without a daemon. Used where a
 * state needs Core to do something on cue (a turn running, a send refused, plan mode on for
 * every chat), which a cassette of a recorded connect can't show. Only names Core really sends.
 */
import type { Page, WebSocketRoute } from "@playwright/test";

export type Obj = Record<string, unknown>;
type Handler = (p: Obj) => unknown;

const BOTS: Obj[] = [
  { id: "exec", name: "Cindro", kind: "executive", standing_session_id: "s_exec", face: { body: "blob", colour: "#E8EAED", state: "idle" } },
  { id: "forge", name: "Forge", kind: "specialist", standing_session_id: "s_forge", face: { body: "orb", colour: "#7FB3FF", state: "idle" } },
];

/** A fixed clock, so screenshots never change with the day. */
const T0 = 1_797_000_000_000;

/** A short finished exchange in Forge's chat. */
export function history(extra: Obj[] = []): { seq: number; ts: number; ev: Obj }[] {
  const evs: Obj[] = [
    { kind: "message", role: "user", text: "Can you check why the nightly build failed?" },
    { kind: "turn_started" },
    { kind: "message", role: "assistant", text: "The nightly build failed because a test waited on a real timer. I switched it to the fake clock and it passes now." },
    { kind: "usage", model: "big-model", input_tokens: 1200, output_tokens: 80 },
    { kind: "final" },
    ...extra,
  ];
  return evs.map((ev, seq) => ({ seq, ts: T0 + seq * 4_000, ev }));
}

export interface ScriptedCoreOpts {
  rows?: { seq: number; ts: number; ev: Obj }[];
  state?: string;
  plan?: Obj;
  vision?: boolean;
  skills?: number;
}

export class ScriptedCore {
  private readonly handlers = new Map<string, Handler>();
  private readonly sockets = new Set<WebSocketRoute>();
  readonly calls: { method: string; params: Obj }[] = [];
  /** `session.send` waits (no reply) while this is on. */
  holdSends = false;
  rows: { seq: number; ts: number; ev: Obj }[];

  constructor(opts: ScriptedCoreOpts = {}) {
    this.rows = opts.rows ?? history();
    const state = opts.state ?? "idle";
    const plan = opts.plan ?? { restricted: false, source: "" };
    const skills = Array.from({ length: opts.skills ?? 14 }, (_, i) => ({ name: `skill_${String(i + 1).padStart(2, "0")}`, description: `Does task number ${String(i + 1)} for you` }));
    const on = (m: string, fn: Handler) => { this.handlers.set(m, fn); };
    on("ping", () => ({ pong: true, ts: T0 }));
    on("session.subscribe", (p) => ({ subscribed: p.session_ids }));
    on("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
    on("bots.list", () => ({ bots: BOTS }));
    on("bots.standing", (p) => ({ bot_id: p.id, session_id: `s_${String(p.id)}` }));
    on("jobs.list", () => ({ jobs: [] }));
    on("approval.pending", () => ({ approvals: [] }));
    on("question.list", () => ({ questions: [] }));
    on("phone.calls.list", () => ({ live: [] }));
    on("agents.running", () => ({ agents: [] }));
    on("ui.prefs.get", () => ({ boot: true, pins: [], rev: 1, detail: "simple" }));
    on("devices.overview", () => ({ devices: [] }));
    on("mode.get_active", () => ({ mode: "normal" }));
    on("schedule.list", () => ({ schedules: [] }));
    on("checkin.list", () => ({ checkins: [] }));
    on("session.history", (p) => {
      const sid = String(p.session_id);
      const events = sid === "s_forge" ? this.rows : [];
      return { compact: true, events, session: { id: sid, model: "big-model", brain: "api", state }, last_seq: events.at(-1)?.seq ?? -1 };
    });
    on("session.cancel", () => ({ ok: true }));
    on("session.send", () => ({ accepted: true }));
    on("session.set_goals", () => ({ ok: true }));
    on("session.switch_brain", () => ({ ok: true }));
    on("session.create", () => ({ session_id: "s_cw1" }));
    on("models.capabilities", () => ({ models: [{ id: "big-model", provider: "api:x", vision: opts.vision ?? true, tools: true, efforts: [] }, { id: "deep-model", provider: "api:x", vision: true, tools: true, efforts: [] }] }));
    on("model.list", () => ({ brain: "codex", models: ["fast-model", "deep-model"] }));
    on("ui.manifest.get", () => ({
      commands: [
        { name: "stop", kind: "session", description: "cancel the in-flight turn" },
        { name: "goal", kind: "session", description: "set a persistent session goal" },
        { name: "home", kind: "navigate", target: "home", description: "jump to Home" },
        { name: "inbox", kind: "navigate", target: "inbox", description: "jump to the Inbox" },
      ],
    }));
    on("command.list", () => ({ commands: [{ name: "watch-video", description: "Watch a video and answer", action_kind: "prompt" }] }));
    on("skills.list", () => ({ skills }));
    on("agents.list", () => ({ agents: [{ name: "researcher", description: "Digs into a topic" }] }));
    on("plan.status", () => plan);
  }

  handle(method: string, fn: Handler): void {
    this.handlers.set(method, fn);
  }

  seen(method: string): Obj[] {
    return this.calls.filter((c) => c.method === method).map((c) => c.params);
  }

  /** Pushes a row into Forge's chat, live. */
  push(ev: Obj): void {
    const row = { seq: (this.rows.at(-1)?.seq ?? -1) + 1, ts: T0 + 60_000 + this.rows.length * 1_000, ev };
    this.rows.push(row);
    this.emit("session.event", { session_id: "s_forge", ...row });
  }

  emit(event: string, data: unknown): void {
    for (const ws of this.sockets) ws.send(JSON.stringify({ v: 1, event, data }));
  }

  /** Answers the page's control socket from now on, and opens `path` connected to it. */
  async open(page: Page, path: string): Promise<void> {
    await page.routeWebSocket(/\/control\/ws/, (ws) => {
      this.sockets.add(ws);
      ws.onClose(() => { this.sockets.delete(ws); });
      ws.onMessage((raw) => {
        const f = JSON.parse(String(raw)) as { id?: number; method?: string; params?: Obj };
        const method = f.method ?? "";
        const params = f.params ?? {};
        this.calls.push({ method, params });
        if (method === "session.send" && this.holdSends) return;
        const h = this.handlers.get(method);
        const out = h ? h(params) : {};
        const err = out && typeof out === "object" && "error" in out ? (out as { error: Obj }).error : undefined;
        ws.send(JSON.stringify(err ? { v: 1, id: f.id, ok: false, error: err } : { v: 1, id: f.id, ok: true, result: out }));
      });
    });
    const frag = new URLSearchParams({ core: "ws://127.0.0.1:9/control/ws", key: "scripted-placeholder-key" }).toString();
    const [base, query = ""] = path.split("?");
    await page.goto(`${base ?? path}${query ? `?${query}` : ""}#${frag}`);
  }
}
