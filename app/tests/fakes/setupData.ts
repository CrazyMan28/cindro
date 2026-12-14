/**
 * S11 test data: what a first-run Core with v2 onboarding answers (PLAN S11 build notes). Plain
 * data and handlers, shared by the component tests' FakeCore (setupCore.ts) and the Playwright
 * fake Core (tests/e2e/fakeCore.ts).
 */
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

type Handler = (p: Obj) => unknown;

/**
 * What a first-run Core answers, by method: the shell's reads plus v2 onboarding. `get`/`set` hold
 * the onboarding state, so start, suspend, finish and the rest move it the way Core does.
 */
export function setupHandlers(get: () => Obj, set: (next: Obj) => Obj, history: Obj[] = []): Record<string, Handler> {
  return {
    ping: () => ({ pong: true }),
    "session.subscribe": (p) => ({ subscribed: p.session_ids }),
    "events.since": () => ({ events: [], has_more: false, last_gseq: 0 }),
    "bots.list": () => ({ bots: BOTS }),
    "bots.standing": (p) => ({ bot_id: p.id, session_id: `s_${String(p.id)}` }),
    "jobs.list": () => ({ jobs: [] }),
    "approval.pending": () => ({ approvals: [] }),
    "question.list": () => ({ questions: [] }),
    "agents.running": () => ({ agents: [] }),
    "ui.prefs.get": () => ({ boot: false, pins: [], rev: 1, detail: "simple" }),
    "devices.overview": () => ({ devices: [] }),
    "mode.get_active": () => ({ mode: "normal" }),
    "schedule.list": () => ({ schedules: [] }),
    "checkin.list": () => ({ checkins: [] }),
    "command.list": () => ({ commands: [] }),
    "plan.status": () => ({ active: false }),
    "recovery_pin.status": () => ({ set: false, locked_until: 0, usable: true, approval_phones: [] }),
    "session.history": (p) => ({ events: p.session_id === "s_setup" || p.session_id === "s_exec" ? history : [], session: { id: p.session_id, model: "m", brain: "api", state: "idle" }, last_seq: history.length - 1 }),
    "session.send": () => ({ accepted: true }),
    "ui.manifest.get": () => ({ commands: [], pages: [] }),
    "settings.get": () => ({ api_keys_set: { openai: false } }),
    "auth.chatgpt.cancel": () => ({}),
    "onboarding.get": () => get(),
    "onboarding.start": (p) => set(state({ phase: "active", session_id: "s_setup", selection: { provider: p.provider, model: p.model, effort: "" } })),
    "onboarding.suspend": () => set({ ...get(), phase: "suspended" }),
    "onboarding.reset": () => set({ ...get(), phase: "active" }),
    "onboarding.finish": () => set({ ...get(), phase: "completed", done: true }),
    "onboarding.retry": () => set({ ...get(), session_state: "" }),
    "onboarding.objective": () => get(),
  };
}
