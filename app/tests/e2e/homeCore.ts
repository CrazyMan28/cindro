/**
 * A Core for Home's browser specs (S02): Contract A over a real WebSocket on loopback (which the
 * dev-link build may reach), holding a busy day: three asks, three tasks, five routines, three
 * devices, with titles long enough to wrap. Standalone: the app's FakeCore reads Vite's
 * `import.meta.env`, which Playwright's runner doesn't have.
 */
import type { AddressInfo } from "node:net";
import type { Page } from "@playwright/test";
import { WebSocketServer } from "ws";

type Handler = (params: Record<string, unknown>) => unknown;

export interface HomeCore {
  url: string;
  close(): Promise<void>;
}

/** Answers each method from `handle`; anything else is Core's `unknown_method`. */
async function startCore(token: string, setup: (handle: (method: string, h: Handler) => void) => void): Promise<HomeCore> {
  const handlers = new Map<string, Handler>();
  setup((m, h) => { handlers.set(m, h); });
  const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await new Promise<void>((r) => wss.once("listening", () => { r(); }));
  wss.on("connection", (ws, req) => {
    const url = new URL(req.url ?? "/", "ws://127.0.0.1");
    if (url.pathname !== "/control/ws" || url.searchParams.get("token") !== token) {
      ws.close(1008, "unauthorized");
      return;
    }
    ws.on("message", (raw: Buffer) => {
      let f: { id?: unknown; method?: unknown; params?: unknown };
      try {
        f = JSON.parse(raw.toString("utf8")) as typeof f;
      } catch {
        return;
      }
      if (typeof f.id !== "number" || typeof f.method !== "string") return;
      const h = handlers.get(f.method);
      const params = (f.params && typeof f.params === "object" ? f.params : {}) as Record<string, unknown>;
      ws.send(JSON.stringify(h ? { v: 1, id: f.id, ok: true, result: h(params) } : { v: 1, id: f.id, ok: false, error: { code: "unknown_method", message: f.method } }));
    });
  });
  const { port } = wss.address() as AddressInfo;
  return {
    url: `ws://127.0.0.1:${String(port)}/control/ws`,
    close: () =>
      new Promise<void>((r) => {
        for (const ws of wss.clients) ws.terminate();
        wss.close(() => { r(); });
      }),
  };
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const KEY = "e2e";

export function startHomeCore(opts: { empty?: boolean } = {}): Promise<HomeCore> {
  return startCore(KEY, (handle) => { day(handle, !opts.empty); });
}

function day(handle: (method: string, h: Handler) => void, busy: boolean) {
  const c = { handle };
  const t0 = Date.now();
  c.handle("ping", () => ({ pong: true }));
  c.handle("session.subscribe", (p) => ({ subscribed: p.session_ids }));
  c.handle("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
  c.handle("bots.list", () => ({
    bots: [
      { id: "exec", name: "Cindro", standing_session_id: "s-exec" },
      { id: "forge", name: "Forge", standing_session_id: "s-forge" },
      { id: "atlas", name: "Atlas", standing_session_id: "s-atlas" },
    ],
  }));
  c.handle("jobs.list", () => ({
    jobs: busy
      ? [
          { id: "j1", session_id: "s-forge", title: "Fix the flaky login test in cindro-web", state: "running", status: "Running tests · 14 of 32 passed", active: true, started: t0 - 6 * MIN },
          { id: "j2", session_id: "s-atlas", title: "Research standing desks under 400 EUR", state: "running", status: "Reading 3 reviews", active: true, started: t0 - 2 * MIN },
          { id: "j3", session_id: "s-exec", title: "Draft the weekly update email", state: "needs_input", status: "Asked you which projects to include", active: true, started: t0 - 20 * MIN },
        ]
      : [],
  }));
  c.handle("approval.pending", () => ({
    approvals: busy
      ? [
          { approval_id: "a1", session_id: "s-forge", question: "Push 3 commits to origin/dev on cindro-web?", risk: "medium", created_at: t0 - 4 * MIN, expires_at: t0 + 26 * MIN },
          { approval_id: "a2", session_id: "", question: "Install the \"ripgrep\" package on Desk PC?", risk: "low", created_at: t0 - 2 * MIN },
        ]
      : [],
  }));
  c.handle("question.list", () => ({
    questions: busy ? [{ question_id: "q1", session_id: "s-exec", question: "Which projects should the weekly update cover?", options: ["All", "Only cindro"] }] : [],
  }));
  c.handle("schedule.list", () => ({
    schedules: busy
      ? [
          { id: "r1", name: "Check the build server", kind: "routine", bot_id: "forge", enabled: true, next_run: t0 + 12 * MIN },
          { id: "c1", name: "Evening recap", kind: "recap", bot_id: "exec", enabled: true, next_run: t0 + 3 * HOUR + 40 * MIN },
          { id: "b1", name: "Morning brief", kind: "briefing", bot_id: "exec", enabled: true, next_run: t0 + 7 * HOUR + 12 * MIN },
          { id: "c2", name: "Prep for Tuesday stand-up", kind: "prep", bot_id: "atlas", enabled: true, next_run: t0 + DAY + 5 * HOUR },
          { id: "r2", name: "Water-the-plants reminder", kind: "reminder", bot_id: "exec", enabled: true, next_run: t0 + 3 * DAY + 2 * HOUR },
        ]
      : [],
  }));
  c.handle("onboarding.get", () => ({ done: false, objectives: { identity: "addressed", devices: "open", goals: "open", memory: "open" } }));
  c.handle("phone.calls.list", () => ({ live: [] }));
  c.handle("devices.overview", () => ({
    devices: [
      { id: "a", name: "Pixel 9", kind: "phone", online: true },
      { id: "b", name: "Laptop", kind: "desktop", online: false },
      { id: "c", name: "Desk PC", kind: "desktop", online: true },
    ],
  }));
  c.handle("home.summary", () => ({
    executive: { name: "Cindro", face: { body: "blob", colour: "#E07A5F", state: "idle" } },
    team: [
      { id: "forge", name: "Forge", face: { body: "pebble", colour: "#6E8BD9", state: "working" } },
      { id: "atlas", name: "Atlas", face: { body: "drop", colour: "#7FB069", state: "working" } },
    ],
    briefing: { id: 7, kind: "morning", title: "Your morning brief", text: "Three things today.", created: t0 - 30 * MIN },
    proposals: [],
    mode: { mode: "normal" },
  }));
  c.handle("auth.health", () => ({}));
  c.handle("mode.get_active", () => ({ mode: "normal", source: "default" }));
}

/** Opens Home on this Core and waits until its three parts have spoken. */
export async function openHome(page: Page, core: HomeCore, size: { width: number; height: number }, path = "/home"): Promise<void> {
  await page.setViewportSize(size);
  await page.goto(`${path}#${new URLSearchParams({ core: core.url, key: KEY }).toString()}`);
  if (path === "/home") await page.getByRole("region", { name: "Coming up" }).getByText("Water-the-plants reminder").waitFor();
}
