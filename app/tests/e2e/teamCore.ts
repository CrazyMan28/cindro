/**
 * A Core for Team's browser specs (S03): Contract A over a real WebSocket on loopback (which the
 * dev-link build may reach), holding a team of six with pins, a bot that needs you and helpers
 * at work. Standalone: the app's FakeCore reads Vite's `import.meta.env`, which Playwright's
 * runner doesn't have. Tests change what it holds (`agents`, `refusePins`) while the page runs,
 * and read what the app sent (`sent`).
 */
import type { AddressInfo } from "node:net";
import type { Page } from "@playwright/test";
import { WebSocketServer } from "ws";

type Params = Record<string, unknown>;
type Answer = { result: unknown } | { error: { code: string; message: string } };

export interface Agent {
  id: string;
  title: string;
  parent_session_id: string;
  state?: string;
  running?: boolean;
  live?: boolean;
}

export interface TeamCore {
  url: string;
  /** What `agents.running` answers next (the app polls it). */
  agents: Agent[];
  /** `ui.prefs.set` is refused while this is set. */
  refusePins: boolean;
  /** The params of every call to `method`, in order. */
  sent(method: string): Params[];
  close(): Promise<void>;
}

export type TeamMode = "data" | "exec" | "nopins" | "manypins";

const KEY = "e2e";
const MIN = 60_000;
const PALETTE = ["#E07A5F", "#6E8BD9", "#7FB069", "#A86FD6", "#3AA6A0", "#D9A13B", "#E06C8A", "#8B93A6"];
const BODIES = ["blob", "pebble", "drop", "flower", "star", "cloud", "clover", "circle"];
const NAMES = ["Cindro", "Forge", "Atlas", "Mia", "Echo", "Ledger"];
const MORE = ["Nova", "Orbit", "Pixel", "Quill", "Rook", "Sage", "Tide", "Umber", "Vega", "Wren"];
const LINES: Record<string, string> = {
  exec: "I moved your 3 pm call to Thursday.",
  forge: "Pushed the fix to dev; CI is green.",
  atlas: "Here are the three best desks under 400 EUR.",
  mia: "Your flight to Lisbon is booked.",
  echo: "Nothing new in the shared inbox.",
  ledger: "December spending is 12% under budget.",
};

const idOf = (name: string) => (name === "Cindro" ? "exec" : name.toLowerCase());

export const HELPERS: Agent[] = [
  { id: "sa1", title: "Run the login test suite", parent_session_id: "s-forge", state: "running", running: true, live: true },
  { id: "sa2", title: "Bisect the flaky commit", parent_session_id: "sa1", state: "running", running: true, live: true },
  { id: "sa3", title: "Compare 3 desk reviews", parent_session_id: "s-atlas", state: "running", running: true, live: true },
];

export async function startTeamCore(mode: TeamMode = "data"): Promise<TeamCore> {
  const t0 = Date.now();
  const names = mode === "exec" ? NAMES.slice(0, 1) : mode === "manypins" ? [...NAMES, ...MORE] : NAMES;
  const bots = names.map((name, i) => {
    const id = idOf(name);
    return {
      id,
      name,
      kind: id === "exec" ? "executive" : "specialist",
      standing_session_id: `s-${id}`,
      face: { body: BODIES[i % BODIES.length], colour: PALETTE[i % PALETTE.length], state: "idle" },
    };
  });
  let pins = mode === "data" ? ["exec", "forge", "atlas"] : mode === "manypins" ? bots.map((b) => b.id) : [];
  const seen = new Map<string, Params[]>();
  const core: TeamCore = {
    url: "",
    agents: mode === "exec" ? [] : HELPERS.map((a) => ({ ...a })),
    refusePins: false,
    sent: (method) => seen.get(method) ?? [],
    close: () => Promise.resolve(),
  };
  const prefs = () => ({ boot: false, detail: "detailed", screens: {}, pins, rev: 1 });
  const answer = (method: string, p: Params): Answer | undefined => {
    switch (method) {
      case "ping": return { result: { pong: true } };
      case "session.subscribe": return { result: { subscribed: p.session_ids } };
      case "events.since": return { result: { events: [], has_more: false, last_gseq: 0 } };
      case "bots.list": return { result: { bots } };
      case "agents.running": return { result: { agents: core.agents } };
      case "ui.prefs.get": return { result: prefs() };
      case "ui.prefs.set":
        if (core.refusePins) return { error: { code: "unavailable", message: "prefs store busy" } };
        if (Array.isArray(p.pins)) pins = p.pins as string[];
        return { result: prefs() };
      case "bots.standing": return { result: { bot_id: p.id, session_id: `s-${String(p.id)}` } };
      case "bots.panel": return { result: { bot: { id: p.id }, tasks: [] } };
      case "session.history": {
        const sid = String(p.session_id);
        const text = LINES[sid.slice(2)] ?? "Okay.";
        return {
          result: {
            session: { id: sid, standing_bot_id: sid.slice(2), state: "idle" },
            last_seq: 2,
            events: [
              { seq: 1, ts: t0 - 40 * MIN, ev: { kind: "message", role: "user", text: "Hi" } },
              { seq: 2, ts: t0 - 39 * MIN, ev: { kind: "message", role: "assistant", text } },
            ],
          },
        };
      }
      case "jobs.list": return { result: { jobs: [] } };
      case "approval.pending":
        return {
          result: {
            approvals: mode === "data"
              ? [{ approval_id: "a1", session_id: "s-mia", question: "Pay 129 EUR for the Lisbon hotel?", risk: "medium", created_at: t0 - 4 * MIN, expires_at: t0 + 26 * MIN }]
              : [],
          },
        };
      case "question.list": return { result: { questions: [] } };
      case "schedule.list": return { result: { schedules: [] } };
      case "checkin.list": return { result: { checkins: [] } };
      case "onboarding.get": return { result: { done: true, objectives: {} } };
      case "phone.calls.list": return { result: { live: [] } };
      case "devices.overview": return { result: { devices: [{ id: "a", name: "Pixel 9", online: true }] } };
      case "mode.get_active": return { result: { mode: "normal", source: "default" } };
      case "auth.health": return { result: {} };
      default: return undefined;
    }
  };

  const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await new Promise<void>((r) => wss.once("listening", () => { r(); }));
  wss.on("connection", (ws, req) => {
    const url = new URL(req.url ?? "/", "ws://127.0.0.1");
    if (url.pathname !== "/control/ws" || url.searchParams.get("token") !== KEY) {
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
      const params = (f.params && typeof f.params === "object" ? f.params : {}) as Params;
      seen.set(f.method, [...(seen.get(f.method) ?? []), params]);
      const a = answer(f.method, params);
      const frame = !a ? { v: 1, id: f.id, ok: false, error: { code: "unknown_method", message: f.method } }
        : "error" in a ? { v: 1, id: f.id, ok: false, error: a.error }
        : { v: 1, id: f.id, ok: true, result: a.result };
      ws.send(JSON.stringify(frame));
    });
  });
  const { port } = wss.address() as AddressInfo;
  core.url = `ws://127.0.0.1:${String(port)}/control/ws`;
  core.close = () =>
    new Promise<void>((r) => {
      for (const ws of wss.clients) ws.terminate();
      wss.close(() => { r(); });
    });
  return core;
}

/** Opens Team on this Core and waits for its list. */
export async function openTeam(page: Page, core: TeamCore, size: { width: number; height: number }, theme: "dark" | "light" = "dark"): Promise<void> {
  await page.setViewportSize(size);
  await page.goto(`/team?theme=${theme}#${new URLSearchParams({ core: core.url, key: KEY }).toString()}`);
  await page.getByRole("list", { name: "Chats" }).waitFor();
}
