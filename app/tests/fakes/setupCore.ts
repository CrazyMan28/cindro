/**
 * S11 test fakes: a FakeCore shaped like a live jarvisd's v2 onboarding (PLAN S11 build notes)
 * and the app opened on it. Shared by the setup flow tests.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { render } from "@testing-library/react";
import { createElement, StrictMode } from "react";
import { App } from "../../src/app";
import { FakeCore, FakeLink } from "../../src/protocol/link/FakeLink";
import { memoryStore } from "../../src/protocol/outbox";

export type Obj = Record<string, unknown>;

export const BOTS: Obj[] = [
  { id: "exec", name: "Cindro", kind: "executive", standing_session_id: "s_exec", face: { body: "blob", colour: "#E8EAED", state: "idle" } },
];

/** As Core lists them: Codex is `chatgpt` unless its account is an API key (onboardingProviders). */
export const PROVIDERS: Obj[] = [
  { id: "chatgpt", label: "Codex", status: "Sign in to Codex on cindro-core.", available: false, models: [] },
  { id: "api:openai", label: "openai", status: "Configure the API key in provider settings.", available: false, models: [] },
  { id: "api:anthropic", label: "anthropic", status: "", available: true, models: [{ id: "model-a", label: "model-a", efforts: [] }] },
];

export const OBJECTIVES = { identity: "addressed", preferences: "open", routines: "open", goals: "open", connections: "open", devices: "open", team: "skipped", memory: "open", proactivity: "open" };

export function state(over: Obj = {}): Obj {
  return {
    version: 2,
    rev: 1,
    phase: "appearance",
    done: false,
    objectives: OBJECTIVES,
    executive: { name: "Cindro", face: { body: "blob", colour: "#e07a4f", state: "idle" }, personality: "", voice_id: "" },
    providers: PROVIDERS,
    selection: { provider: "", model: "", effort: "" },
    busy: false,
    session_state: "",
    cards: {},
    card_order: [],
    ...over,
  };
}

export const IDENTITY: Obj = { id: "c1", kind: "identity", name: "Nova", user_name: "Sam", status: "pending", revision: 1 };
export const CHAT: Obj[] = [
  { seq: 0, ts: 1, ev: { kind: "message", role: "assistant", text: "Hi! I'm here.\nCINDRO_CARD {\"kind\":\"pair\"}" } },
  { seq: 1, ts: 2, ev: { kind: "chat_card", card_id: "c1", card_type: "setup_review", card: { kind: "identity", name: "Nova" } } },
];

/** A card row in the setup session for each card id. */
export const cardRows = (ids: string[], from = 2): Obj[] =>
  ids.map((id, i) => ({ seq: from + i, ts: from + i, ev: { kind: "chat_card", card_id: id, card_type: "setup_review", card: {} } }));

export const active = (over: Obj = {}): Obj =>
  state({ phase: "active", session_id: "s_setup", selection: { provider: "api:anthropic", model: "model-a" }, cards: { c1: IDENTITY }, card_order: ["c1"], ...over });

export function core(initial: Obj = state(), history: Obj[] = []) {
  let st = initial;
  const c = new FakeCore();
  const set = (next: Obj) => { st = next; return st; };
  c.handle("ping", () => ({ pong: true }));
  c.handle("session.subscribe", (p) => ({ subscribed: p.session_ids }));
  c.handle("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
  c.handle("bots.list", () => ({ bots: BOTS }));
  c.handle("bots.standing", (p) => ({ bot_id: p.id, session_id: `s_${String(p.id)}` }));
  c.handle("jobs.list", () => ({ jobs: [] }));
  c.handle("approval.pending", () => ({ approvals: [] }));
  c.handle("question.list", () => ({ questions: [] }));
  c.handle("agents.running", () => ({ agents: [] }));
  c.handle("ui.prefs.get", () => ({ boot: false, pins: [], rev: 1, detail: "simple" }));
  c.handle("devices.overview", () => ({ devices: [] }));
  c.handle("mode.get_active", () => ({ mode: "normal" }));
  c.handle("schedule.list", () => ({ schedules: [] }));
  c.handle("checkin.list", () => ({ checkins: [] }));
  c.handle("command.list", () => ({ commands: [] }));
  c.handle("plan.status", () => ({ active: false }));
  c.handle("recovery_pin.status", () => ({ set: false, locked_until: 0, usable: true, approval_phones: [] }));
  c.handle("session.history", (p) => ({ events: p.session_id === "s_setup" || p.session_id === "s_exec" ? history : [], session: { id: p.session_id, model: "m", brain: "api", state: "idle" }, last_seq: history.length - 1 }));
  c.handle("session.send", () => ({ accepted: true }));
  c.handle("ui.manifest.get", () => ({ commands: [], pages: [] }));
  c.handle("settings.get", () => ({ api_keys_set: { openai: false } }));
  c.handle("auth.chatgpt.cancel", () => ({}));
  c.handle("onboarding.get", () => st);
  c.handle("onboarding.start", (p) => set(state({ phase: "active", session_id: "s_setup", selection: { provider: p.provider, model: p.model, effort: "" } })));
  c.handle("onboarding.suspend", () => set({ ...st, phase: "suspended" }));
  c.handle("onboarding.reset", () => set({ ...st, phase: "active" }));
  c.handle("onboarding.finish", () => set({ ...st, phase: "completed", done: true }));
  c.handle("onboarding.retry", () => set({ ...st, session_state: "" }));
  c.handle("onboarding.objective", () => st);
  return { c, set, get: () => st };
}

export function open(path: string, c: FakeCore | null, opts: { strict?: boolean; width?: number } = {}) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: opts.width ?? 1280 });
  window.dispatchEvent(new Event("resize"));
  const outbox = memoryStore();
  const link = c ? new FakeLink(c, { outbox }) : null;
  const history = createMemoryHistory({ initialEntries: [path] });
  const app = createElement(App, { link, history });
  const view = render(opts.strict ? createElement(StrictMode, null, app) : app);
  return { link: link as FakeLink, history, outbox, view };
}
