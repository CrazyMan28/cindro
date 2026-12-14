/**
 * A fake Core inside the page (S09 visual baselines): Playwright answers the app's control
 * WebSocket itself, so a spec can show a screen full of rows with no jarvisd and with times that
 * read the same on any day ("9 min", not a date that drifts). Methods it has no answer for get
 * Core's own `unknown_method`. Shapes follow what jarvisd sends (the cassettes and the S09 probes).
 * `FakeSetupCore` below is S11's stateful one for setup.
 */
import type { Page, WebSocketRoute } from "@playwright/test";
import { type Obj, setupHandlers, state } from "../fakes/setupData";

type Params = Record<string, unknown>;
export type Handler = (params: Params) => unknown;

const MIN = 60_000;

/** The Inbox's data as of `now`: everything a segment shows, times relative to it. */
export function inboxData(now: number): Record<string, Handler> {
  const face = (body: string, colour: string) => ({ body, colour, state: "idle" });
  const bots = [
    { id: "exec", name: "Cindro", kind: "executive", standing_session_id: "s_exec", face: face("blob", "#E8EAED") },
    { id: "forge", name: "Forge", kind: "specialist", standing_session_id: "s_forge", face: face("orb", "#7FB3FF") },
    { id: "atlas", name: "Atlas", kind: "specialist", standing_session_id: "s_atlas", face: face("star", "#F28B82") },
  ];
  const note = (id: number, kind: string, urgency: string, title: string, body: string, ago: number) => ({
    id, agent: "exec", kind, urgency, title, body, state: "sent", created: now - ago, deliver_after: now - ago, sent_at: now - ago, payload: {},
  });
  return {
    "bots.list": () => ({ bots }),
    "bots.standing": (p) => ({ bot_id: p.id, session_id: `s_${String(p.id)}` }),
    "approval.pending": () => ({
      approvals: [{ approval_id: "ap_1", session_id: "s_forge", kind: "tool", question: "Delete the old build folder?", risk: "medium", created_at: now - 9 * MIN, expires_at: now + 60 * MIN }],
    }),
    "question.list": () => ({
      questions: [{ question_id: "q_1", session_id: "s_atlas", question: "Which repo should I watch for failing builds?", options: ["cindro", "web"], created_at: now - 2 * MIN }],
    }),
    "notify.list": () => ({
      notifications: [
        note(1, "alert", "high", "CI is red on main", "The integration suite failed twice in a row on the payments service.", 4 * MIN),
        note(2, "brief", "normal", "Morning brief", "3 meetings today. Forge fixed the flaky login test overnight.", 95 * MIN),
        note(3, "reminder", "normal", "Call the plumber before Friday", "", 26 * 60 * MIN),
      ],
    }),
    "notify.ack": () => ({ ok: true }),
    "proactive.items.list": () => ({
      items: [{ id: 7, source: "email", kind: "message", sender: "Dana <dana@example.com>", subject: "Lunch on Friday?", summary: "Dana asks whether Friday at noon still works.", urgency: "normal", state: "told", created: now - 30 * MIN, told_at: now - 30 * MIN }],
    }),
    "review.list": () => ({
      proposals: [
        { id: 3, kind: "memory", by: "forge", session_id: "s_forge", payload: { text: "Likes oat milk in coffee" }, state: "pending", created: now - 50 * MIN },
        { id: 6, kind: "skill", by: "atlas", session_id: "s_atlas", payload: { name: "vendor-compare", description: "Compares vendor quotes side by side" }, state: "pending", created: now - 3 * 60 * MIN },
      ],
    }),
    "inbox.list": () => ({
      messages: [
        { id: 11, from: "forge", to_agent: "user", kind: "msg", body: "Found 3 failing tests in payments. Want me to fix them?", state: "queued", thread: "t-1", created: now - 6 * MIN, sender_name: "Forge", conversation_bot_id: "forge" },
      ],
    }),
    "inbox.threads": (p) => ({ threads: p.agent === "exec" ? [{ thread: "t-2", last_id: 21, messages: 1, queued: 0 }] : [] }),
    "inbox.thread": (p) =>
      p.thread === "t-2"
        ? { messages: [{ id: 21, from: "atlas", to_agent: "exec", kind: "msg", body: "The vendor list is ready for your review.", state: "delivered", thread: "t-2", created: now - 40 * MIN, sender_name: "Atlas", conversation_bot_id: "atlas" }] }
        : { messages: [{ id: 11, from: "forge", to_agent: "user", kind: "msg", body: "Found 3 failing tests in payments. Want me to fix them?", state: "queued", thread: "t-1", created: now - 6 * MIN, sender_name: "Forge", conversation_bot_id: "forge" }] },
    "inbox.ack": () => ({ ok: true }),
    "phone.calls.list": () => ({
      bots: [],
      live: [],
      reachable: true,
      recent: [{ call_id: "c1", bot_id: "forge", bot_name: "Forge", peer: "101", peer_label: "Dr. Lee's office", direction: "outbound", state: "ended", outcome: "completed", reason: "Book the dentist", started_at: now - 2 * 60 * MIN, answered_at: now - 2 * 60 * MIN, ended_at: now - 2 * 60 * MIN + 65_000, duration_s: 65, transcript: ["Bot: Hi, I'd like to book a cleaning.", "Caller: We have Friday at 3."] }],
    }),
  };
}

/** What every screen asks on connect, answered as a quiet, idle Core. */
const BOOT: Record<string, Handler> = {
  ping: () => ({ pong: true, ts: Date.now() }),
  "session.subscribe": (p) => ({ subscribed: p.session_ids ?? [] }),
  "events.since": () => ({ events: [], has_more: false, last_gseq: 0 }),
  "jobs.list": () => ({ jobs: [] }),
  "agents.running": () => ({ agents: [] }),
  "agents.list": () => ({ agents: [] }),
  "ui.prefs.get": () => ({ boot: true, pins: [], rev: 1, detail: "simple" }),
  "devices.overview": () => ({ devices: [], machines: [], server: { emergency_stop: false, face_state: "idle", id: "server", kind: "server", name: "vm", online: true, tasks_running: 0 }, work_waiting: 0 }),
  "mode.get_active": () => ({ mode: "normal", label: "Normal" }),
  "schedule.list": () => ({ schedules: [] }),
  "checkin.list": () => ({ checkins: [] }),
  "onboarding.get": () => ({ done: true, objectives: {} }),
  "ui.manifest.get": () => ({ commands: [] }),
  "command.list": () => ({ commands: [] }),
  "skills.list": () => ({ skills: [] }),
  "plan.status": () => ({ active: false }),
  "recovery_pin.status": () => ({ set: false, locked_until: 0, usable: true, approval_phones: [] }),
  "session.history": (p) => ({ events: [], session: { id: p.session_id, model: "m", brain: "api", state: "idle" }, last_seq: -1 }),
};

/** The dev link the app is opened with; the page never really dials it. */
export const FAKE_FRAGMENT = new URLSearchParams({ core: "ws://127.0.0.1:9/control/ws", key: "fake-core-placeholder-key" }).toString();

/** Answers the app's control socket on `page` with `handlers` (over the idle boot answers). */
export async function fakeCore(page: Page, handlers: Record<string, Handler>): Promise<void> {
  const all = { ...BOOT, ...handlers };
  await page.routeWebSocket(/\/control\/ws/, (ws) => {
    ws.onMessage((raw) => {
      let frame: { id?: unknown; method?: unknown; params?: unknown };
      try {
        frame = JSON.parse(typeof raw === "string" ? raw : raw.toString()) as typeof frame;
      } catch {
        return;
      }
      if (frame.id === undefined || typeof frame.method !== "string") return;
      const handler = all[frame.method];
      const params = (frame.params && typeof frame.params === "object" ? frame.params : {}) as Params;
      const reply = handler
        ? { v: 1, id: frame.id, ok: true, result: handler(params) }
        : { v: 1, id: frame.id, ok: false, error: { code: "unknown_method", message: `unknown method: ${frame.method}` } };
      ws.send(JSON.stringify(reply));
    });
  });
}

const HOST = "127.0.0.1:65530";
const URL = `ws://${HOST}/control/ws`;

/**
 * A fake Core for Playwright (S11): the page's control WebSocket is routed to this table instead
 * of a jarvisd (`page.routeWebSocket`, no server), so a spec can drive Stage mode, Wake, the setup
 * chat and You're set with exact states. Answers come from the shared setup data (the component
 * tests' FakeCore uses the same table); a spec can add or override methods and push events.
 */
export class FakeSetupCore {
  private st: Obj;
  private readonly extra = new Map<string, Handler>();
  private readonly sockets: WebSocketRoute[] = [];
  readonly seen: { method: string; params: Obj }[] = [];

  constructor(initial: Obj = state(), private readonly history: Obj[] = []) {
    this.st = initial;
  }

  get state(): Obj {
    return this.st;
  }

  set(next: Obj): Obj {
    this.st = next;
    return next;
  }

  handle(method: string, fn: Handler): void {
    this.extra.set(method, fn);
  }

  /** Every request of `method` so far, in order. */
  calls(method: string): Obj[] {
    return this.seen.filter((c) => c.method === method).map((c) => c.params);
  }

  emit(event: string, data: Obj): void {
    for (const ws of this.sockets) ws.send(JSON.stringify({ v: 1, event, data }));
  }

  /** Routes the page's Core socket here; open the app with `path(…)`. */
  async attach(page: Page): Promise<void> {
    await page.routeWebSocket(new RegExp(HOST.replace(/\./g, "\\.")), (ws) => {
      this.sockets.push(ws);
      ws.onMessage((m) => { this.answer(ws, String(m)); });
    });
  }

  /** An app path that connects to this Core (the dev link's fragment). */
  path(to: string): string {
    return `${to}#${new URLSearchParams({ core: URL, key: "fake-key" }).toString()}`;
  }

  private answer(ws: WebSocketRoute, raw: string): void {
    const f = JSON.parse(raw) as { id?: number; method?: string; params?: Obj };
    if (typeof f.id !== "number" || typeof f.method !== "string") return;
    const params = f.params ?? {};
    this.seen.push({ method: f.method, params });
    const base = setupHandlers(() => this.st, (n) => this.set(n), this.history);
    const fn = this.extra.get(f.method) ?? base[f.method];
    if (!fn) {
      ws.send(JSON.stringify({ v: 1, id: f.id, ok: false, error: { code: "unknown_method", message: `unknown method ${f.method}` } }));
      return;
    }
    void Promise.resolve(fn(params)).then((result) => { ws.send(JSON.stringify({ v: 1, id: f.id, ok: true, result })); });
  }
}
