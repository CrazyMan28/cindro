/**
 * A scripted Core for the chat's component tests (S04/S05): two bots, Forge's chat holding the
 * rows a test gives it, and every read the composer makes. `open` renders the whole app at a
 * path over a FakeLink, so a test drives the real thread, composer and outbox.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { createElement } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { App } from "../../src/app";
import { FakeCore, FakeLink } from "../../src/protocol/link/FakeLink";
import { memoryStore } from "../../src/protocol/outbox";

export type Obj = Record<string, unknown>;
export interface HistRow { seq: number; ts: number; ev: Obj }

export const BOTS: Obj[] = [
  { id: "exec", name: "Cindro", kind: "executive", standing_session_id: "s_exec", face: { body: "blob", colour: "#E8EAED", state: "idle" } },
  { id: "forge", name: "Forge", kind: "specialist", standing_session_id: "s_forge", face: { body: "orb", colour: "#7FB3FF", state: "idle" } },
];

export interface CoreOpts {
  events?: HistRow[];
  /** Core's session row state for s_forge (running keeps the turn going). */
  state?: string;
  model?: string;
  vision?: boolean;
  plan?: Obj;
  send?: (p: Obj) => unknown;
}

/** Forge's chat with a turn running (no `final` yet). */
export const running: HistRow[] = [
  { seq: 0, ts: 1_000, ev: { kind: "message", role: "user", text: "do the thing" } },
  { seq: 1, ts: 1_100, ev: { kind: "turn_started" } },
];

export function core(opts: CoreOpts = {}): FakeCore {
  const c = new FakeCore();
  let plan: Obj = opts.plan ?? { restricted: false, source: "" };
  c.handle("ping", () => ({ pong: true }));
  c.handle("session.subscribe", (p) => ({ subscribed: p.session_ids }));
  c.handle("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
  c.handle("bots.list", () => ({ bots: BOTS }));
  c.handle("bots.standing", (p) => ({ bot_id: p.id, session_id: `s_${String(p.id)}` }));
  c.handle("jobs.list", () => ({ jobs: [] }));
  c.handle("approval.pending", () => ({ approvals: [] }));
  c.handle("question.list", () => ({ questions: [] }));
  c.handle("phone.calls.list", () => ({ live: [] }));
  c.handle("agents.running", () => ({ agents: [] }));
  c.handle("ui.prefs.get", () => ({ boot: true, pins: [], rev: 1, detail: "simple" }));
  c.handle("devices.overview", () => ({ devices: [] }));
  c.handle("mode.get_active", () => ({ mode: "normal" }));
  c.handle("schedule.list", () => ({ schedules: [] }));
  c.handle("checkin.list", () => ({ checkins: [] }));
  c.handle("session.history", (p) => {
    const sid = String(p.session_id);
    const events = sid === "s_forge" ? (opts.events ?? []) : [];
    return { events, session: { id: sid, model: opts.model ?? "big-model", brain: "api", state: opts.state ?? "idle" }, last_seq: events.at(-1)?.seq ?? -1 };
  });
  c.handle("session.cancel", () => ({}));
  c.handle("session.send", (p) => (opts.send ? opts.send(p) : { accepted: true }));
  c.handle("session.set_goals", () => ({ ok: true }));
  c.handle("session.switch_brain", () => ({ ok: true }));
  c.handle("session.create", () => ({ session_id: "s_cw1" }));
  c.handle("models.capabilities", () => ({
    models: [{ id: "big-model", provider: "api:x", vision: opts.vision ?? true, tools: true, efforts: [] }],
  }));
  c.handle("model.list", () => ({ brain: "codex", models: ["fast-model", "deep-model"] }));
  c.handle("ui.manifest.get", () => ({
    commands: [
      { name: "new", kind: "session", description: "start a fresh chat session" },
      { name: "stop", kind: "session", description: "cancel the in-flight turn" },
      { name: "goal", kind: "session", description: "set a persistent session goal" },
      { name: "y", kind: "session", description: "approve the pending action" },
      { name: "home", kind: "navigate", target: "home", description: "jump to Home" },
      { name: "canvas", kind: "navigate", target: "canvas", description: "jump to Canvas" },
      { name: "openpr", kind: "verb", verb: "diff.open_pr", description: "push + open a pull request" },
    ],
  }));
  c.handle("command.list", () => ({ commands: [{ name: "watch-video", description: "Watch a video and answer", action_kind: "prompt" }] }));
  c.handle("command.invoke", (p) => ({ prompt: `Watch this: ${String(p.args)}`, executed: false }));
  c.handle("skills.list", () => ({ skills: [{ name: "internal_docs", description: "What Cindro can do" }] }));
  c.handle("skills.invoke", (p) => ({ message: `[skill ${String(p.name)}] ${String(p.args)}` }));
  c.handle("agents.list", () => ({ agents: [{ name: "researcher", description: "Digs into a topic" }] }));
  c.handle("agents.dispatch", () => ({ session_id: "s_ag1" }));
  c.handle("plan.status", () => plan);
  c.handle("plan.enter", () => { plan = { restricted: true, source: "self" }; return {}; });
  c.handle("plan.exit", () => { plan = { restricted: false, source: "" }; return {}; });
  return c;
}

/** Renders the app at `path`; `outbox` seeds the outbox file (as a restart would find it). */
export function open(path: string, c = core(), opts: { outbox?: unknown } = {}) {
  const link = new FakeLink(c, { outbox: memoryStore(opts.outbox) });
  const history = createMemoryHistory({ initialEntries: [path] });
  render(createElement(App, { link, history }));
  return { c, link, history };
}

export const field = (name = "Forge") => screen.findByRole("combobox", { name: `Message ${name}` });
export const sendBtn = () => screen.getByRole("button", { name: /^(Send|Queue)$/ });
export const log = () => screen.findByRole("log", { name: "Chat with Forge" });
export const type = (el: HTMLElement, text: string) => { fireEvent.change(el, { target: { value: text } }); };
export const enter = (el: HTMLElement, extra: Obj = {}) => { fireEvent.keyDown(el, { key: "Enter", ...extra }); };
export const png = (name = "shot.png") => new File([new Uint8Array([1, 2, 3])], name, { type: "image/png" });
export const paste = (el: HTMLElement, file: File) => {
  fireEvent.paste(el, { clipboardData: { items: [{ kind: "file", type: file.type, getAsFile: () => file }], files: [file], types: ["Files"] } });
};
/** A user row Core echoes into Forge's chat. */
export const echo = (c: FakeCore, seq: number, text: string, extra: Obj = {}) => {
  c.emit("session.event", { session_id: "s_forge", seq, ts: 2_000 + seq, ev: { kind: "message", role: "user", text, ...extra } });
};
export const finalRow = (c: FakeCore, seq: number, extra: Obj = {}) => {
  c.emit("session.event", { session_id: "s_forge", seq, ts: 2_000 + seq, ev: { kind: "final", ...extra } });
};
/** Lets pending promises and timers of a few ms run. */
export const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));
