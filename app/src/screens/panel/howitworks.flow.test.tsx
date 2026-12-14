/**
 * P02 a bot's "How it works" tab through the real app and a FakeCore shaped like a live jarvisd
 * (PLAN P02 build notes and review fixes): look (Bot Studio), brain (Chat · Work · Phone), what it
 * may do alone, routines, Chief of staff (Cindro's page only), More, and the phone's fingerprint
 * gate. Each part opens short, keeps the focus where you are, and never sends a change you didn't
 * choose; a change Core holds waits for your OK; Undo puts back exactly what was there.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../app";
import { ms } from "../../design/motion";
import { tokens } from "../../design/tokens";
import { faceSpec } from "../../face/spec";
import { TierGate } from "../../protocol/contractC/tierGate";
import type { LinkRole } from "../../protocol/link/CoreLink";
import { FakeCore, FakeLink } from "../../protocol/link/FakeLink";
import { memoryStore } from "../../protocol/outbox";

type Obj = Record<string, unknown>;

const FORGE_IDENTITY = { name: "Forge", body: "drop", colour: tokens.botPalette[1], personality: "Fixes builds" };

function bots(stage = "supervised"): Obj[] {
  return [
    { id: "exec", name: "Cindro", kind: "executive", standing_session_id: "s_exec", identity: { name: "Cindro", body: "blob", colour: tokens.botPalette[0], personality: "" }, stage: "inherit", face: { body: "blob", colour: tokens.botPalette[0], state: "idle" } },
    { id: "forge", name: "Forge", kind: "specialist", standing_session_id: "s_forge", identity: FORGE_IDENTITY, voice_id: "", stage, stage_source: "user", face: { body: "drop", colour: tokens.botPalette[1], state: "idle" } },
  ];
}

const PROFILES = {
  profiles: [
    { role_key: "executive", provider: "codex", model: "gpt-5.5", effort: "high", fallback: [] },
    { role_key: "worker.default", provider: "claude", model: "sonnet", effort: "medium", fallback: [] },
  ],
  roles: ["executive", "talker", "phone", "worker.default"],
  providers: ["codex", "chatgpt", "claude", "api:openai", "api:gemini"],
  efforts: {
    codex: ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"],
    chatgpt: ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"],
    claude: ["low", "medium", "high", "xhigh"],
    "api:openai": ["minimal", "low", "medium", "high"],
  },
};

const ROUTINES: Obj[] = [
  { id: "r1", name: "Check CI", bot_id: "forge", cron: "0 9 * * *", prompt: "Check the CI", enabled: true, next_run: 1, next_run_display: "Mon, Dec 14 at 9:00 AM", tz: "Europe/London", kind: "job" },
  { id: "r2", name: "Daily briefing", bot_id: "", cron: "0 8 * * *", prompt: "brief", enabled: true, next_run: 1, next_run_display: "Tue at 8:00 AM", tz: "", kind: "briefing" },
  { id: "r3", name: "Tidy downloads", bot_id: "", cron: "every 60m", prompt: "tidy", enabled: true, next_run: 1, next_run_display: "Today at 3:00 PM", tz: "", kind: "job" },
  { id: "r4", name: "Ada's thing", bot_id: "ada", cron: "0 7 * * *", prompt: "x", enabled: true, next_run: 1, next_run_display: "Tue at 7:00 AM", tz: "", kind: "job" },
];

/** Cindro's page with more routines than its first view shows. */
const MANY: Obj[] = [
  { id: "m1", name: "Water plants", bot_id: "", cron: "0 9 * * *", prompt: "water", enabled: true, next_run: 1, next_run_display: "Tue at 9:00 AM", tz: "", kind: "job" },
  { id: "m2", name: "Tidy downloads", bot_id: "", cron: "every 60m", prompt: "tidy", enabled: true, next_run: 1, next_run_display: "Today at 3:00 PM", tz: "", kind: "job" },
  { id: "m3", name: "Weekly wrap-up", bot_id: "", cron: "0 17 * * 5", prompt: "wrap", enabled: false, next_run: 0, tz: "", kind: "job" },
  { id: "m4", name: "Stretch", bot_id: "", cron: "0 11 * * *", prompt: "stretch", enabled: true, next_run: 1, next_run_display: "Tue at 11:00 AM", tz: "", kind: "job" },
];

interface Opts {
  stage?: string;
  profiles?: Obj[];
  routines?: Obj[];
  proactive?: Obj;
  loops?: Obj[];
  orders?: Obj[];
  budgets?: Record<string, number>;
  rules?: Obj[];
  voiceBrain?: Obj;
}

function core(opts: Opts = {}) {
  const c = new FakeCore();
  let stage = opts.stage ?? "supervised";
  let voiceBrain: Obj = opts.voiceBrain ?? { provider: "codex", model: "gpt-5.5", voice: "", source: "executive" };
  c.handle("ping", () => ({ pong: true }));
  c.handle("session.subscribe", (p) => ({ subscribed: p.session_ids }));
  c.handle("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
  c.handle("bots.list", () => ({ bots: bots(stage) }));
  c.handle("bots.standing", (p) => ({ bot_id: p.id, session_id: `s_${String(p.id)}` }));
  c.handle("bots.panel", (p) => ({
    bot: bots(stage).find((b) => b.id === p.id) ?? { id: p.id },
    standing_session_id: `s_${String(p.id)}`,
    activity: { label: "Idle" },
    computer: { state: "none" },
    tasks: [],
    library: { files: [], root: "", memories: 0, skills: [] },
    voice_brain: voiceBrain,
    suggestions: [],
  }));
  c.handle("bots.identity.set", (p) => ({ id: p.id, identity: p.identity }));
  c.handle("bots.voice.set", (p) => ({ id: p.id, voice_id: p.voice_id }));
  c.handle("bots.stage.set", (p) => {
    stage = String(p.stage);
    return { stage };
  });
  c.handle("bots.architecture.get", (p) => ({ id: p.id, architecture: "talker" }));
  c.handle("bots.architecture.set", (p) => ({ id: p.id, architecture: p.architecture }));
  c.handle("bots.archive", () => ({ ok: true }));
  c.handle("bots.restore", () => ({ ok: true }));
  c.handle("profile.list", () => ({ ...PROFILES, profiles: opts.profiles ?? PROFILES.profiles }));
  c.handle("profile.set", () => ({ ok: true, warning: "" }));
  c.handle("profile.remove", () => ({ ok: true }));
  c.handle("profile.test", () => ({ state: "testing" }));
  c.handle("capacity.get", () => ({ provider_caps: { codex: 3 }, reserved_interactive: 1, agent_budgets: opts.budgets ?? {} }));
  c.handle("capacity.set", (p) => ({ provider_caps: { codex: 3 }, reserved_interactive: 1, agent_budgets: p.agent_budgets ?? {} }));
  c.handle("model.list", (p) => ({ brain: p.brain ?? "codex", models: p.brain === "claude" ? ["opus", "sonnet"] : ["gpt-5.5"] }));
  c.handle("voice.list_voices", () => ({
    voices: [{ id: "paul", label: "Paul", custom: false, slug: "paul", source: "stock" }, { id: "mine", label: "My voice", custom: true, slug: "mine", source: "upload" }],
    default: "paul",
  }));
  c.handle("schedule.list", () => ({ schedules: opts.routines ?? ROUTINES }));
  c.handle("schedule.set_enabled", () => ({ ok: true }));
  c.handle("schedule.run_now", () => ({ ok: true, session_id: "s_run" }));
  c.handle("schedule.remove", () => ({ ok: true }));
  c.handle("schedule.create", () => ({ id: "r9" }));
  c.handle("schedule.update", () => ({ ok: true }));
  c.handle("schedule.webhook_token", () => ({ token: "SECRET-TOKEN-123", enabled: true }));
  c.handle("emergency.status", () => ({ engaged: false, schedules_paused: false }));
  c.handle("checkin.list", () => ({ checkins: [] }));
  c.handle("briefing.list", () => ({ briefings: [] }));
  c.handle("proactive.get", () => ({ briefing_time: "08:00", briefing_days: "daily", briefing_follow_quiet: false, quiet_start: "22:00", quiet_end: "07:00", tz: "Europe/London", vips: ["boss@x.com"], break_quiet: "vips", alert_levels: { mail: "important", calendar: "urgent", code: "important", jobs: "urgent" }, ...opts.proactive }));
  c.handle("proactive.set", (p) => ({ ...p }));
  c.handle("proactive.loops.list", () => ({ loops: opts.loops ?? [{ id: 1, title: "Reply to Sam", owner: "user", due_at: 0, state: "open" }, { id: 2, title: "Book dentist", owner: "user", due_at: 0, state: "open" }] }));
  c.handle("proactive.loops.add", () => ({ id: 3 }));
  c.handle("proactive.loops.close", () => ({ ok: true }));
  c.handle("proactive.rules.list", () => ({ rules: opts.rules ?? [] }));
  c.handle("proactive.rules.set", () => ({ id: 7 }));
  c.handle("proactive.rules.remove", () => ({ ok: true }));
  c.handle("proactive.orders.list", () => ({ orders: opts.orders ?? [] }));
  c.handle("proactive.orders.put", (p) => ({ ...p, id: p.id ?? "ord_1", state: "pending", approval_id: "", next_run: 0 }));
  c.handle("proactive.orders.approve", () => ({ state: "needs_approval", approval_id: "a_ord" }));
  c.handle("proactive.orders.pause", (p) => ({ id: p.id, state: "paused" }));
  c.handle("proactive.orders.resume", (p) => ({ id: p.id, state: "pending" }));
  c.handle("proactive.orders.remove", () => ({ ok: true }));
  c.handle("proactive.orders.run_now", () => ({ ok: true }));
  c.handle("approval.cancel", () => ({}));
  c.handle("jobs.list", () => ({ jobs: [] }));
  c.handle("approval.pending", () => ({ approvals: [] }));
  c.handle("question.list", () => ({ questions: [] }));
  c.handle("phone.calls.list", () => ({ live: [] }));
  c.handle("agents.running", () => ({ agents: [] }));
  c.handle("ui.prefs.get", () => ({ boot: true, pins: [], rev: 1, detail: "simple" }));
  c.handle("session.history", (p) => ({ events: [], session: { id: p.session_id, model: "big-model", brain: "api", state: "idle" }, last_seq: -1 }));
  c.handle("devices.overview", () => ({ devices: [] }));
  c.handle("mode.get_active", () => ({ mode: "normal" }));
  c.handle("onboarding.get", () => ({ done: true, objectives: {} }));
  c.handle("ui.manifest.get", () => ({ commands: [] }));
  c.handle("command.list", () => ({ commands: [] }));
  c.handle("skills.list", () => ({ skills: [] }));
  c.handle("plan.status", () => ({ active: false }));
  c.handle("recovery_pin.status", () => ({ set: false, locked_until: 0, usable: true, approval_phones: [] }));
  c.handle("action.list", () => ({ actions: [], metrics: {} }));
  c.handle("task.list", () => ({ tasks: [] }));
  c.handle("ledger.list", () => ({ holds: [] }));
  c.handle("memory.list", () => ({ memories: [] }));
  c.handle("notes.list", () => ({ notes: [], size: 0, max: 16000, version: "v" }));
  c.handle("workspace.list", (p) => ({ roots: [{ id: `primary-${String(p.bot)}`, name: "Forge", owner: p.bot, owner_access: "read_write" }] }));
  c.handle("workspace.manifest", () => ({ root: "/w", files: [], truncated: false, skipped: [] }));
  return Object.assign(c, {
    setVoiceBrain(v: Obj) {
      voiceBrain = v;
    },
  });
}

class ClientLink extends FakeLink {
  override get role(): LinkRole {
    return "client";
  }
}

/** Every call P02 makes that Core marks biometric on the phone (DeviceServer::tierFor). */
const BIOMETRIC = [
  "bots.identity.set",
  "bots.stage.set",
  "profile.set",
  "profile.remove",
  "schedule.create",
  "schedule.update",
  "proactive.set",
  "proactive.orders.put",
  "proactive.orders.approve",
  "proactive.orders.resume",
  "proactive.orders.remove",
  "proactive.orders.run_now",
  "proactive.rules.set",
  "proactive.rules.remove",
] as const;

/** A phone whose Core marks every P02 biometric call so, with a fingerprint prompt the test answers. */
class PhoneLink extends FakeLink {
  readonly confirm = vi.fn<(reason: string) => Promise<boolean>>(() => Promise.resolve(true));
  private readonly tier = new TierGate(new Map(BIOMETRIC.map((m) => [m, "biometric"])), { role: "phone", confirm: (r) => this.confirm(r) });
  override get role(): LinkRole {
    return "phone";
  }
  protected override get gate(): TierGate {
    return this.tier;
  }
}

function setWidth(w: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: w });
  window.dispatchEvent(new Event("resize"));
}

function open(path = "/team/forge", c: FakeCore = core(), link?: FakeLink) {
  setWidth(1280);
  const l = link ?? new FakeLink(c, { outbox: memoryStore() });
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App link={l} history={history} />);
  return { c, link: l, history };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  setWidth(1024);
});

/** Opens the bot's "How it works" tab and returns its panel. */
async function how(bot = "Forge") {
  const p = await screen.findByRole("region", { name: `${bot}'s panel` });
  fireEvent.click(within(p).getByRole("tab", { name: "How it works" }));
  return within(p).getByRole("tabpanel");
}
const part = (tp: HTMLElement, name: string) => within(tp).getByRole("region", { name });
/** What the app sent, without the `request_id` a mutating call carries (checked once below). */
const sent = (c: FakeCore, method: string) =>
  c.seen(method).map((p) => {
    const rest: Record<string, unknown> = { ...p };
    delete rest.request_id;
    return rest;
  });
/** Opens a row's ⋯ menu and returns it. */
function menuOf(scope: HTMLElement, name: string) {
  fireEvent.click(within(scope).getByRole("button", { name: `More for ${name}` }));
  return within(scope).getByRole("menu", { name });
}
/** Everything a person can touch in a part of the page. */
const touchables = (el: HTMLElement) =>
  ["button", "radio", "switch", "combobox", "textbox", "spinbutton", "tab", "menuitem", "link", "checkbox"].flatMap((role) => within(el).queryAllByRole(role));

describe("the How it works tab (P02)", () => {
  it("is the panel's fourth tab, and arrows and End reach it", async () => {
    open();
    const p = await screen.findByRole("region", { name: "Forge's panel" });
    const tabs = within(p).getAllByRole("tab").map((t) => t.textContent);
    expect(tabs).toEqual(["Activity", "Tasks", "Library", "How it works"]);
    const list = within(p).getByRole("tablist");
    fireEvent.keyDown(list, { key: "End" });
    expect(within(p).getByRole("tab", { name: "How it works" })).toHaveAttribute("aria-selected", "true");
    expect(within(p).getByRole("tab", { name: "How it works" })).toHaveFocus();
    fireEvent.keyDown(list, { key: "Home" });
    fireEvent.keyDown(list, { key: "ArrowLeft" });
    expect(within(p).getByRole("tab", { name: "How it works" })).toHaveAttribute("aria-selected", "true");
  });

  it("opens short: each part shows a line, and the editors stay folded", async () => {
    open();
    const tp = await how();
    for (const name of ["Look", "Brain", "On its own", "Routines"]) expect(part(tp, name)).toBeInTheDocument();
    expect(within(tp).queryByRole("region", { name: "Chief of staff" })).toBeNull();
    expect(within(tp).queryByRole("textbox", { name: "Name" })).toBeNull();
    expect(within(tp).queryByRole("tablist", { name: "Forge's brain" })).toBeNull();
    expect(within(tp).queryByRole("region", { name: "More" })).toBeNull();
  });

  it("Cindro's first view, with four routines, has about ten things to touch", async () => {
    open("/team/exec", core({ routines: MANY }));
    const tp = await how("Cindro");
    await within(part(tp, "Routines")).findByText("Water plants");
    await within(part(tp, "Chief of staff")).findByRole("button", { name: "Open Chief of staff" });
    // Ten as P02 and P06 left it, plus P07's Daily limit opener: still about ten.
    expect(touchables(tp).length).toBeLessThanOrEqual(11);
    // The first two routines show; the rest wait behind All 4 routines.
    expect(within(part(tp, "Routines")).queryByText("Weekly wrap-up")).toBeNull();
    fireEvent.click(within(part(tp, "Routines")).getByRole("button", { name: "All 4 routines" }));
    expect(within(part(tp, "Routines")).getByText("Weekly wrap-up")).toBeInTheDocument();
    expect(within(part(tp, "Routines")).getByRole("button", { name: "Add a routine" })).toBeInTheDocument();
  });

  it("a bot that is no longer on the team shows where to go, never its id or an endless outline", async () => {
    const c = core();
    open("/team/forge", c);
    const tp = await how();
    c.handle("bots.list", () => ({ bots: bots().filter((b) => b.id !== "forge") }));
    act(() => { c.emit("bots.changed", { id: "forge" }); });
    expect(await within(tp).findByText("Forge isn't on your team now.")).toBeInTheDocument();
    expect(within(tp).getByRole("button", { name: "Back to the team" })).toBeInTheDocument();
  });
});

describe("Look (Bot Studio)", () => {
  it("shows one line (shape, colour, voice), not a second face and name", async () => {
    open();
    const look = part(await how(), "Look");
    expect(await within(look).findByText("Drop · Blue · Same voice as Cindro")).toBeInTheDocument();
    expect(within(look).queryByRole("img")).toBeNull();
  });

  it("Change look saves name, shape, colour and personality, and Undo puts them back", async () => {
    const { c } = open();
    const look = part(await how(), "Look");
    fireEvent.click(within(look).getByRole("button", { name: "Change look" }));
    const name = within(look).getByRole("textbox", { name: "Name" });
    expect(name).toHaveValue("Forge");
    fireEvent.change(name, { target: { value: "Smith" } });
    fireEvent.click(within(within(look).getByRole("radiogroup", { name: "Shape" })).getByRole("radio", { name: "Star" }));
    fireEvent.click(within(within(look).getByRole("radiogroup", { name: "Colour" })).getByRole("radio", { name: "Teal" }));
    fireEvent.change(within(look).getByRole("textbox", { name: "Personality" }), { target: { value: "Builds things" } });
    fireEvent.click(within(look).getByRole("button", { name: "Save look" }));
    await waitFor(() => {
      expect(sent(c, "bots.identity.set")).toEqual([{ id: "forge", identity: { name: "Smith", body: "star", colour: tokens.botPalette[4], personality: "Builds things" } }]);
    });
    const status = await screen.findByRole("status", { name: /Saved Smith's look/ });
    fireEvent.click(within(status).getByRole("button", { name: "Undo" }));
    await waitFor(() => {
      expect(sent(c, "bots.identity.set")[1]).toEqual({ id: "forge", identity: FORGE_IDENTITY });
    });
  });

  it("Undo writes back what Core had, not a shape or colour the bot never had", async () => {
    const c = core();
    c.handle("bots.list", () => ({ bots: bots().map((b) => (b.id === "forge" ? { ...b, identity: { name: "Forge", body: "", colour: "", personality: "" }, face: {} } : b)) }));
    open("/team/forge", c);
    const look = part(await how(), "Look");
    fireEvent.click(await within(look).findByRole("button", { name: "Change look" }));
    fireEvent.change(within(look).getByRole("textbox", { name: "Name" }), { target: { value: "Smith" } });
    fireEvent.click(within(look).getByRole("button", { name: "Save look" }));
    // Only the name was touched: no colour is made up for it.
    await waitFor(() => { expect(sent(c, "bots.identity.set")[0]).toEqual({ id: "forge", identity: { name: "Smith", body: "", colour: "", personality: "" } }); });
    fireEvent.click(within(await screen.findByRole("status", { name: /Saved Smith's look/ })).getByRole("button", { name: "Undo" }));
    await waitFor(() => { expect(sent(c, "bots.identity.set")[1]).toEqual({ id: "forge", identity: { name: "Forge", body: "", colour: "", personality: "" } }); });
  });

  it("opening moves the focus to Name; Esc closes it and gives the focus back to Change look", async () => {
    const { c } = open();
    const look = part(await how(), "Look");
    const opener = within(look).getByRole("button", { name: "Change look" });
    fireEvent.click(opener);
    expect(opener).toHaveAttribute("aria-expanded", "true");
    const name = within(look).getByRole("textbox", { name: "Name" });
    expect(name).toHaveFocus();
    fireEvent.change(name, { target: { value: "Smith" } });
    fireEvent.keyDown(name, { key: "Escape" });
    expect(within(look).queryByRole("textbox", { name: "Name" })).toBeNull();
    expect(opener).toHaveFocus();
    expect(opener).toHaveAttribute("aria-expanded", "false");
    expect(c.seen("bots.identity.set")).toHaveLength(0);
    // The panel itself stays open.
    expect(screen.getByRole("region", { name: "Forge's panel" })).toBeInTheDocument();
  });

  it("Cancel gives the focus back to Change look", async () => {
    open();
    const look = part(await how(), "Look");
    const opener = within(look).getByRole("button", { name: "Change look" });
    fireEvent.click(opener);
    fireEvent.click(within(look).getByRole("button", { name: "Cancel" }));
    expect(opener).toHaveFocus();
  });

  it("See it shows five states and plays every state, without saving anything", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { c } = open();
    const look = part(await how(), "Look");
    fireEvent.click(within(look).getByRole("button", { name: "Change look" }));
    const strip = within(look).getByRole("radiogroup", { name: "See it" });
    expect(within(strip).getAllByRole("radio").map((r) => r.textContent)).toEqual(["Idle", "Listening", "Thinking", "Working", "Needs you"]);
    fireEvent.click(within(strip).getByRole("radio", { name: "Thinking" }));
    expect(within(look).getByRole("img", { name: /^Forge, Thinking/ })).toBeInTheDocument();
    fireEvent.click(within(look).getByRole("button", { name: "Play every state" }));
    const seen = new Set<string>();
    for (let i = 0; i < faceSpec.states.length; i++) {
      const label = within(look).getByRole("img").getAttribute("aria-label") ?? "";
      seen.add(label.split(", ")[1] ?? "");
      act(() => { vi.advanceTimersByTime(ms("seeIt")); });
    }
    expect(seen.size).toBe(faceSpec.states.length);
    expect(c.seen("bots.identity.set")).toHaveLength(0);
  });

  it("the voice is part of the look: saved only on Save, put back by Cancel and by Undo", async () => {
    const { c } = open();
    const look = part(await how(), "Look");
    fireEvent.click(within(look).getByRole("button", { name: "Change look" }));
    const voice = within(look).getByRole("combobox", { name: "Speaks with" });
    expect(await within(voice).findByRole("option", { name: "Same as Cindro (Paul)" })).toBeInTheDocument();
    fireEvent.change(voice, { target: { value: "mine" } });
    expect(c.seen("bots.voice.set")).toHaveLength(0);
    fireEvent.click(within(look).getByRole("button", { name: "Cancel" }));
    expect(c.seen("bots.voice.set")).toHaveLength(0);
    fireEvent.click(within(look).getByRole("button", { name: "Change look" }));
    expect(within(look).getByRole("combobox", { name: "Speaks with" })).toHaveValue("");
    fireEvent.change(within(look).getByRole("combobox", { name: "Speaks with" }), { target: { value: "paul" } });
    fireEvent.click(within(look).getByRole("button", { name: "Save look" }));
    await waitFor(() => { expect(sent(c, "bots.voice.set")).toEqual([{ id: "forge", voice_id: "paul" }]); });
    fireEvent.click(within(await screen.findByRole("status", { name: /Saved Forge's look/ })).getByRole("button", { name: "Undo" }));
    await waitFor(() => { expect(sent(c, "bots.voice.set")[1]).toEqual({ id: "forge", voice_id: "" }); });
  });

  it("on Cindro's own page the default voice is Cindro's own", async () => {
    open("/team/exec");
    const look = part(await how("Cindro"), "Look");
    fireEvent.click(within(look).getByRole("button", { name: "Change look" }));
    expect(await within(within(look).getByRole("combobox", { name: "Speaks with" })).findByRole("option", { name: "Cindro's own voice (Paul)" })).toBeInTheDocument();
  });
});

describe("Brain (Chat · Work · Phone)", () => {
  async function editor(c: FakeCore = core()) {
    open("/team/forge", c);
    const brain = part(await how(), "Brain");
    fireEvent.click(within(brain).getByRole("button", { name: "Change brain" }));
    return brain;
  }
  const panelOf = (brain: HTMLElement) => within(brain).getByRole("tabpanel");

  it("the line says what the bot thinks with; Chat saves this bot's own Brain, with Undo", async () => {
    const c = core();
    open("/team/forge", c);
    const brain = part(await how(), "Brain");
    expect(within(brain).getByText(/Uses the default · gpt-5\.5/)).toBeInTheDocument();
    fireEvent.click(within(brain).getByRole("button", { name: "Change brain" }));
    const tabs = within(brain).getByRole("tablist", { name: "Forge's brain" });
    expect(within(tabs).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Chat", "Work", "Phone"]);
    const tp = panelOf(brain);
    fireEvent.change(await within(tp).findByRole("combobox", { name: "Service" }), { target: { value: "claude" } });
    fireEvent.change(within(tp).getByRole("combobox", { name: "Model" }), { target: { value: "sonnet-4" } });
    fireEvent.change(within(tp).getByRole("combobox", { name: "Effort" }), { target: { value: "high" } });
    fireEvent.click(within(tp).getByRole("button", { name: "Save brain" }));
    await waitFor(() => {
      expect(sent(c, "profile.set")).toEqual([{ profile: { role_key: "agent:forge", provider: "claude", model: "sonnet-4", effort: "high" } }]);
    });
    // Forge had no Brain of its own: Undo takes the new one away again.
    fireEvent.click(within(await screen.findByRole("status", { name: /Chat brain is now Claude · sonnet-4/ })).getByRole("button", { name: "Undo" }));
    await waitFor(() => { expect(sent(c, "profile.remove")).toEqual([{ role_key: "agent:forge" }]); });
  });

  it("Save keeps the rest of the profile (fallback, limits, sign-in and chat-only)", async () => {
    const own = { role_key: "agent:forge", provider: "claude", model: "opus", effort: "high", fallback: ["worker.default"], ctx_budget: 9000, concurrency: 2, timeout_s: 60, auth_ref: "work-key", device_affinity: "", chat_only: true, updated: 5, brain: "claude", unsupported: "" };
    const c = core({ profiles: [...PROFILES.profiles, own] });
    const brain = await editor(c);
    const tp = panelOf(brain);
    expect(await within(tp).findByText("If it can't answer: sonnet · Claude")).toBeInTheDocument();
    fireEvent.change(within(tp).getByRole("combobox", { name: "Effort" }), { target: { value: "low" } });
    fireEvent.click(within(tp).getByRole("button", { name: "Save brain" }));
    await waitFor(() => {
      expect(sent(c, "profile.set")).toEqual([{ profile: { role_key: "agent:forge", provider: "claude", model: "opus", effort: "low", fallback: ["worker.default"], ctx_budget: 9000, concurrency: 2, timeout_s: 60, auth_ref: "work-key", device_affinity: "", chat_only: true } }]);
    });
    // Undo puts the whole old profile back.
    fireEvent.click(within(await screen.findByRole("status", { name: /Chat brain is now/ })).getByRole("button", { name: "Undo" }));
    await waitFor(() => {
      expect(sent(c, "profile.set")[1]).toEqual({ profile: { role_key: "agent:forge", provider: "claude", model: "opus", effort: "high", fallback: ["worker.default"], ctx_budget: 9000, concurrency: 2, timeout_s: 60, auth_ref: "work-key", device_affinity: "", chat_only: true } });
    });
  });

  it("Model offers the service's own models and still takes any words", async () => {
    const brain = await editor();
    const tp = panelOf(brain);
    fireEvent.change(await within(tp).findByRole("combobox", { name: "Service" }), { target: { value: "claude" } });
    const model = within(tp).getByRole("combobox", { name: "Model" });
    const listId = model.getAttribute("list") ?? "";
    await waitFor(() => {
      expect([...(document.getElementById(listId)?.querySelectorAll("option") ?? [])].map((o) => o.value)).toEqual(["opus", "sonnet"]);
    });
  });

  it("Effort lists only the service's own efforts, in words, and is gone for a service without any", async () => {
    const brain = await editor();
    const tp = panelOf(brain);
    fireEvent.change(await within(tp).findByRole("combobox", { name: "Service" }), { target: { value: "api:openai" } });
    const effort = within(tp).getByRole("combobox", { name: "Effort" });
    const options = within(effort).getAllByRole("option").filter((o) => (o as HTMLOptionElement).value);
    expect(options.map((o) => (o as HTMLOptionElement).value)).toEqual(["minimal", "low", "medium", "high"]);
    expect(options.map((o) => o.textContent)).toEqual(["Least", "Quick", "Normal", "Thorough"]);
    fireEvent.change(within(tp).getByRole("combobox", { name: "Service" }), { target: { value: "api:gemini" } });
    expect(within(tp).queryByRole("combobox", { name: "Effort" })).toBeNull();
  });

  it("Work is shared by every bot and saves the shared key", async () => {
    const c = core();
    const brain = await editor(c);
    fireEvent.click(within(brain).getByRole("tab", { name: "Work" }));
    const tp = panelOf(brain);
    expect(within(tp).getByText("Shared by every bot")).toBeInTheDocument();
    const model = await within(tp).findByRole("combobox", { name: "Model" });
    expect(model).toHaveValue("sonnet");
    fireEvent.change(model, { target: { value: "opus" } });
    fireEvent.click(within(tp).getByRole("button", { name: "Save brain" }));
    await waitFor(() => {
      expect(sent(c, "profile.set")).toEqual([{ profile: { role_key: "worker.default", provider: "claude", model: "opus", effort: "medium", fallback: [] } }]);
    });
  });

  it("Phone with no shared Brain yet claims no service; Save waits for one", async () => {
    const c = core();
    const brain = await editor(c);
    fireEvent.click(within(brain).getByRole("tab", { name: "Phone" }));
    const tp = panelOf(brain);
    const service = await within(tp).findByRole("combobox", { name: "Service" });
    expect(service).toHaveValue("");
    expect(within(tp).getByRole("button", { name: "Save brain" })).toBeDisabled();
    fireEvent.change(service, { target: { value: "chatgpt" } });
    fireEvent.click(within(tp).getByRole("button", { name: "Save brain" }));
    await waitFor(() => { expect(sent(c, "profile.set")).toEqual([{ profile: { role_key: "phone", provider: "chatgpt", model: "", effort: "" } }]); });
  });

  it("a half-made change survives switching tabs, and Home and End move between them", async () => {
    const brain = await editor();
    const tablist = within(brain).getByRole("tablist", { name: "Forge's brain" });
    fireEvent.change(await within(panelOf(brain)).findByRole("combobox", { name: "Model" }), { target: { value: "half-typed" } });
    fireEvent.keyDown(tablist, { key: "End" });
    expect(within(brain).getByRole("tab", { name: "Phone" })).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(tablist, { key: "Home" });
    expect(within(brain).getByRole("tab", { name: "Chat" })).toHaveFocus();
    expect(within(panelOf(brain)).getByRole("combobox", { name: "Model" })).toHaveValue("half-typed");
  });

  it("Use default removes this bot's own Brain, then the line reads Core's default again", async () => {
    const c = core({ profiles: [...PROFILES.profiles, { role_key: "agent:forge", provider: "claude", model: "opus", effort: "high", fallback: [] }], voiceBrain: { provider: "claude", model: "opus", voice: "", source: "agent:forge" } });
    open("/team/forge", c);
    const brain = part(await how(), "Brain");
    expect(await within(brain).findByText("opus · Claude")).toBeInTheDocument();
    fireEvent.click(within(brain).getByRole("button", { name: "Change brain" }));
    fireEvent.click(await within(panelOf(brain)).findByRole("button", { name: "Use default" }));
    await waitFor(() => { expect(sent(c, "profile.remove")).toEqual([{ role_key: "agent:forge" }]); });
    c.handle("profile.list", () => PROFILES);
    c.setVoiceBrain({ provider: "codex", model: "gpt-5.5", voice: "", source: "executive" });
    act(() => { c.emit("profile.changed", { role_key: "agent:forge" }); });
    expect(await within(brain).findByText("Uses the default · gpt-5.5")).toBeInTheDocument();
    // Undo gives Forge its own Brain back.
    fireEvent.click(within(await screen.findByRole("status", { name: /Chat brain is back to the default/ })).getByRole("button", { name: "Undo" }));
    await waitFor(() => { expect(sent(c, "profile.set")).toEqual([{ profile: { role_key: "agent:forge", provider: "claude", model: "opus", effort: "high", fallback: [] } }]); });
  });

  it("Test shows the result for this service and model only, and a change clears it", async () => {
    const c = core();
    const brain = await editor(c);
    const tp = panelOf(brain);
    fireEvent.change(await within(tp).findByRole("combobox", { name: "Service" }), { target: { value: "chatgpt" } });
    fireEvent.change(within(tp).getByRole("combobox", { name: "Model" }), { target: { value: "gpt-5.5" } });
    fireEvent.click(within(tp).getByRole("button", { name: "Test" }));
    await waitFor(() => { expect(sent(c, "profile.test")).toEqual([{ provider: "chatgpt", model: "gpt-5.5" }]); });
    expect(await within(tp).findByText("Testing…")).toBeInTheDocument();
    // Another window's test of another model is not this one's answer.
    act(() => { c.emit("profile.test.result", { provider: "chatgpt", model: "gpt-4", ok: true, detail: "Other model replied." }); });
    expect(within(tp).queryByText("Other model replied.")).toBeNull();
    act(() => { c.emit("profile.test.result", { provider: "chatgpt", model: "gpt-5.5", ok: false, detail: "Sign in with ChatGPT on this inference host first." }); });
    expect(await within(tp).findByText("Sign in with ChatGPT on this inference host first.")).toBeInTheDocument();
    fireEvent.change(within(tp).getByRole("combobox", { name: "Model" }), { target: { value: "gpt-5" } });
    expect(within(tp).queryByText("Sign in with ChatGPT on this inference host first.")).toBeNull();
  });

  it("a model the service doesn't list asks in words, and Use anyway sends force", async () => {
    const c = core();
    let first = true;
    c.handle("profile.set", () => {
      if (first) {
        first = false;
        return { error: { code: "unsupported", message: "sonnet-9 isn't in the claude catalog" } };
      }
      return { ok: true, warning: "sonnet-9 isn't in the claude catalog" };
    });
    const brain = await editor(c);
    const tp = panelOf(brain);
    fireEvent.change(await within(tp).findByRole("combobox", { name: "Service" }), { target: { value: "claude" } });
    fireEvent.change(within(tp).getByRole("combobox", { name: "Model" }), { target: { value: "sonnet-9" } });
    fireEvent.click(within(tp).getByRole("button", { name: "Save brain" }));
    expect(await within(tp).findByText("Claude doesn't list sonnet-9. Use it anyway?")).toBeInTheDocument();
    expect(within(tp).getByRole("button", { name: "Pick another" })).toBeInTheDocument();
    fireEvent.click(within(tp).getByRole("button", { name: "Use anyway" }));
    await waitFor(() => {
      expect(sent(c, "profile.set")[1]).toEqual({ profile: { role_key: "agent:forge", provider: "claude", model: "sonnet-9", effort: "" }, force: true });
    });
  });

  it("a held change waits for your OK, is not shown as done, and the ask can be opened or cancelled", async () => {
    const c = core();
    c.handle("profile.set", () => ({ needs_approval: true, pending_approval: true, applied: false, state: "awaiting_authorization", approval_id: "a1" }));
    const { history } = open("/team/forge", c);
    const brain = part(await how(), "Brain");
    fireEvent.click(within(brain).getByRole("button", { name: "Change brain" }));
    const tp = panelOf(brain);
    fireEvent.change(await within(tp).findByRole("combobox", { name: "Model" }), { target: { value: "gpt-6" } });
    fireEvent.click(within(tp).getByRole("button", { name: "Save brain" }));
    expect(await within(tp).findByText("Waiting for your OK")).toBeInTheDocument();
    expect(within(brain).queryByText(/gpt-6/, { selector: "p" })).toBeNull();
    expect(screen.queryByRole("status", { name: /brain is now/ })).toBeNull();
    fireEvent.click(within(tp).getByRole("button", { name: "Cancel the ask" }));
    await waitFor(() => { expect(sent(c, "approval.cancel")).toEqual([{ approval_id: "a1" }]); });
    fireEvent.click(within(tp).getByRole("button", { name: "Save brain" }));
    fireEvent.click(await within(tp).findByRole("button", { name: "Open what needs you" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/inbox/needs-you"); });
  });
});

describe("Daily limit (P07)", () => {
  it("says No limit, and Change saves this bot's tokens a day with merge", async () => {
    const { c } = open();
    const limit = part(await how(), "Daily limit");
    expect(await within(limit).findByText("No limit")).toBeInTheDocument();
    // It swaps itself for the editor, so it never claims to stay folded.
    expect(within(limit).getByRole("button", { name: "Change daily limit" })).not.toHaveAttribute("aria-expanded");
    fireEvent.click(within(limit).getByRole("button", { name: "Change daily limit" }));
    fireEvent.change(within(limit).getByRole("spinbutton", { name: "Tokens a day" }), { target: { value: "50000" } });
    fireEvent.click(within(limit).getByRole("button", { name: "Save limit" }));
    await waitFor(() => { expect(sent(c, "capacity.set")).toEqual([{ agent_budgets: { forge: 50000 }, merge: true }]); });
  });

  it("shows the limit Core keeps, and No limit clears it", async () => {
    const { c } = open("/team/forge", core({ budgets: { forge: 20000 } }));
    const limit = part(await how(), "Daily limit");
    expect(await within(limit).findByText("Up to 20,000 tokens a day")).toBeInTheDocument();
    fireEvent.click(within(limit).getByRole("button", { name: "Change daily limit" }));
    fireEvent.click(within(limit).getByRole("button", { name: "No limit" }));
    await waitFor(() => { expect(sent(c, "capacity.set")).toEqual([{ agent_budgets: { forge: 0 }, merge: true }]); });
  });
});

describe("On its own (stage)", () => {
  async function stage(c: FakeCore = core()) {
    open("/team/forge", c);
    const tp = await how();
    const st = part(tp, "On its own");
    fireEvent.click(within(st).getByRole("button", { name: "Change what Forge may do alone" }));
    return { tp, st, g: within(st).getByRole("radiogroup", { name: "What Forge may do alone" }) };
  }

  it("shows the stage in one line until you change it", async () => {
    open();
    const st = part(await how(), "On its own");
    expect(await within(st).findByText("Ask first. Asks you before each change.")).toBeInTheDocument();
    expect(within(st).queryByRole("radiogroup")).toBeNull();
  });

  it("lowering applies at once, with Undo", async () => {
    const c = core();
    const { g } = await stage(c);
    expect(within(g).getByRole("radio", { name: "Ask first" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(within(g).getByRole("radio", { name: "Just watch" }));
    await waitFor(() => { expect(sent(c, "bots.stage.set")).toEqual([{ id: "forge", stage: "observe" }]); });
    act(() => { c.emit("bots.changed", { id: "forge" }); });
    await waitFor(() => { expect(within(g).getByRole("radio", { name: "Just watch" })).toHaveAttribute("aria-checked", "true"); });
    fireEvent.click(within(await screen.findByRole("status", { name: /Forge now: Just watch/ })).getByRole("button", { name: "Undo" }));
    await waitFor(() => { expect(sent(c, "bots.stage.set")[1]).toEqual({ id: "forge", stage: "supervised" }); });
  });

  it("arrow keys only move between the choices; nothing is sent until Enter", async () => {
    const c = core();
    const { g } = await stage(c);
    const ask = within(g).getByRole("radio", { name: "Ask first" });
    fireEvent.keyDown(ask, { key: "ArrowLeft" });
    fireEvent.keyDown(within(g).getByRole("radio", { name: "Just watch" }), { key: "ArrowRight" });
    fireEvent.keyDown(within(g).getByRole("radio", { name: "Ask first" }), { key: "ArrowRight" });
    expect(c.seen("bots.stage.set")).toHaveLength(0);
    fireEvent.keyDown(within(g).getByRole("radio", { name: "Same as the team" }), { key: "Enter" });
    await waitFor(() => { expect(sent(c, "bots.stage.set")).toEqual([{ id: "forge", stage: "inherit" }]); });
  });

  it("raising waits for your OK with what it waits for, then lands when Core applies it", async () => {
    const c = core({ stage: "observe" });
    c.handle("bots.stage.set", () => ({ approval_id: "a2", state: "needs_approval" }));
    const { st, g } = await stage(c);
    fireEvent.click(within(g).getByRole("radio", { name: "Same as the team" }));
    expect(await within(st).findByText("Waiting for your OK")).toBeInTheDocument();
    expect(within(st).getByText("to let Forge: Same as the team")).toBeInTheDocument();
    expect(within(g).getByRole("radio", { name: "Just watch" })).toHaveAttribute("aria-checked", "true");
    expect(within(g).getByRole("radio", { name: "Same as the team" })).toHaveAttribute("data-pending", "true");
    c.handle("bots.list", () => ({ bots: bots("inherit") }));
    act(() => { c.emit("bots.changed", { id: "forge" }); });
    await waitFor(() => { expect(within(g).getByRole("radio", { name: "Same as the team" })).toHaveAttribute("aria-checked", "true"); });
    expect(within(st).queryByText("Waiting for your OK")).toBeNull();
  });

  it("a denied ask stops waiting", async () => {
    const c = core({ stage: "observe" });
    c.handle("bots.stage.set", () => ({ approval_id: "a2", state: "needs_approval" }));
    const { st, g } = await stage(c);
    fireEvent.click(within(g).getByRole("radio", { name: "Ask first" }));
    expect(await within(st).findByText("Waiting for your OK")).toBeInTheDocument();
    act(() => { c.emit("approval.resolved", { approval_id: "a2", decision: "deny" }); });
    await waitFor(() => { expect(within(st).queryByText("Waiting for your OK")).toBeNull(); });
  });

  it("Cancel withdraws the ask", async () => {
    const c = core({ stage: "observe" });
    c.handle("bots.stage.set", () => ({ approval_id: "a2", state: "needs_approval" }));
    const { st, g } = await stage(c);
    fireEvent.click(within(g).getByRole("radio", { name: "Ask first" }));
    fireEvent.click(await within(st).findByRole("button", { name: "Cancel the ask" }));
    await waitFor(() => { expect(sent(c, "approval.cancel")).toEqual([{ approval_id: "a2" }]); });
    await waitFor(() => { expect(within(st).queryByText("Waiting for your OK")).toBeNull(); });
  });

  it("Core's host-security hold reads the same", async () => {
    const c = core();
    c.handle("bots.stage.set", () => ({ needs_approval: true, pending_approval: true, applied: false, approval_id: "a3" }));
    const { st, g } = await stage(c);
    fireEvent.click(within(g).getByRole("radio", { name: "Just watch" }));
    expect(await within(st).findByText("Waiting for your OK")).toBeInTheDocument();
  });
});

describe("Routines", () => {
  const list = (tp: HTMLElement, bot = "Forge") => within(part(tp, "Routines")).getByRole("list", { name: `${bot}'s routines` });

  it("lists this bot's routines, not the built-in briefing or another bot's", async () => {
    open();
    const l = list(await how());
    await within(l).findByText("Check CI");
    expect(within(l).getByText("Mon, Dec 14 at 9:00 AM")).toBeInTheDocument();
    for (const other of ["Daily briefing", "Tidy downloads", "Ada's thing"]) expect(within(l).queryByText(other)).toBeNull();
  });

  it("a routine that reports to a thread says where, in the row's second line (M.workflows)", async () => {
    const reports = { ...ROUTINES[0], report_thread: "CI reports", target: "proxmox-op-host1" };
    open("/team/forge", core({ routines: [reports] }));
    const l = list(await how());
    const row = (await within(l).findByText("Check CI")).closest("li");
    if (!row) throw new Error("no row");
    expect(within(row).getByText("Mon, Dec 14 at 9:00 AM · Reports in CI reports")).toBeInTheDocument();
    // The target is Core's routing id, not words: it is never shown.
    expect(within(row).queryByText(/proxmox/)).toBeNull();
  });

  it("Cindro's page lists the routines with no bot, still without the briefing", async () => {
    open("/team/exec");
    const l = list(await how("Cindro"), "Cindro");
    await within(l).findByText("Tidy downloads");
    expect(within(l).queryByText("Daily briefing")).toBeNull();
    expect(within(l).queryByText("Check CI")).toBeNull();
  });

  it("each row is its switch and one More menu", async () => {
    open();
    const l = list(await how());
    const row = (await within(l).findByText("Check CI")).closest("li");
    if (!row) throw new Error("no row");
    expect(within(row).getAllByRole("switch")).toHaveLength(1);
    expect(within(row).getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["More for Check CI"]);
    const menu = menuOf(row, "Check CI");
    expect(within(menu).getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["Run now", "Edit", "Remove"]);
    expect(within(menu).getAllByRole("menuitem")[0]).toHaveFocus();
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(within(menu).getByRole("menuitem", { name: "Edit" })).toHaveFocus();
    fireEvent.keyDown(menu, { key: "Escape" });
    expect(within(row).queryByRole("menu")).toBeNull();
    expect(within(row).getByRole("button", { name: "More for Check CI" })).toHaveFocus();
  });

  it("the switch turns a routine off and refetches the list", async () => {
    const { c } = open();
    const l = list(await how());
    const sw = await within(l).findByRole("switch", { name: "Check CI" });
    expect(sw).toHaveAttribute("aria-checked", "true");
    const before = c.seen("schedule.list").length;
    fireEvent.click(sw);
    await waitFor(() => { expect(sent(c, "schedule.set_enabled")).toEqual([{ id: "r1", enabled: false }]); });
    await waitFor(() => { expect(c.seen("schedule.list").length).toBeGreaterThan(before); });
  });

  it("Run now starts it; when it doesn't start, it says whether STOP is on", async () => {
    const c = core();
    open("/team/forge", c);
    const l = list(await how());
    await within(l).findByText("Check CI");
    fireEvent.click(within(menuOf(l, "Check CI")).getByRole("menuitem", { name: "Run now" }));
    await waitFor(() => { expect(sent(c, "schedule.run_now")).toEqual([{ id: "r1" }]); });
    expect(await screen.findByRole("status", { name: /Check CI started/ })).toBeInTheDocument();
    c.handle("schedule.run_now", () => ({ ok: false, session_id: "" }));
    c.handle("emergency.status", () => ({ engaged: true, schedules_paused: true }));
    fireEvent.click(within(menuOf(l, "Check CI")).getByRole("menuitem", { name: "Run now" }));
    expect(await screen.findByRole("status", { name: "Check CI didn't start: STOP is on." })).toBeInTheDocument();
    c.handle("emergency.status", () => ({ engaged: false, schedules_paused: false }));
    fireEvent.click(within(menuOf(l, "Check CI")).getByRole("menuitem", { name: "Run now" }));
    expect(await screen.findByRole("status", { name: "Check CI didn't start." })).toBeInTheDocument();
  });

  it("a refused Run now shows Core's words on the row and raises no toast", async () => {
    const c = core();
    c.handle("schedule.run_now", () => ({ error: { code: "no_schedule", message: "unknown schedule: r1" } }));
    open("/team/forge", c);
    const l = list(await how());
    await within(l).findByText("Check CI");
    fireEvent.click(within(menuOf(l, "Check CI")).getByRole("menuitem", { name: "Run now" }));
    expect(await within(l).findByText("unknown schedule: r1")).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: /didn't start/ })).toBeNull();
  });

  it("Remove hides it at once with Undo; Undo keeps it exactly as it was (its bot, kind and settings)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { c } = open();
    const l = list(await how());
    await within(l).findByText("Check CI");
    fireEvent.click(within(menuOf(l, "Check CI")).getByRole("menuitem", { name: "Remove" }));
    await waitFor(() => { expect(within(l).queryByText("Check CI")).toBeNull(); });
    const status = await screen.findByRole("status", { name: /Removed Check CI/ });
    fireEvent.click(within(status).getByRole("button", { name: "Undo" }));
    expect(await within(l).findByText("Check CI")).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(ms("undoHold") * 2); });
    expect(c.seen("schedule.remove")).toHaveLength(0);
    expect(c.seen("schedule.create")).toHaveLength(0);
  });

  it("Remove without Undo removes it from Core when the Undo runs out", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { c } = open();
    const l = list(await how());
    await within(l).findByText("Check CI");
    fireEvent.click(within(menuOf(l, "Check CI")).getByRole("menuitem", { name: "Remove" }));
    expect(c.seen("schedule.remove")).toHaveLength(0);
    act(() => { vi.advanceTimersByTime(ms("undoHold") + 1); });
    await waitFor(() => { expect(sent(c, "schedule.remove")).toEqual([{ id: "r1" }]); });
  });

  it("Edit starts from the routine's own When, sends only what changed, and says plainly when Core can't read a time", async () => {
    const c = core();
    open("/team/forge", c);
    const l = list(await how());
    await within(l).findByText("Check CI");
    fireEvent.click(within(menuOf(l, "Check CI")).getByRole("menuitem", { name: "Edit" }));
    const form = within(l).getByRole("group", { name: "Edit Check CI" });
    expect(within(form).getByRole("textbox", { name: "Name" })).toHaveFocus();
    expect(within(within(form).getByRole("radiogroup", { name: "When" })).getByRole("radio", { name: "Every day" })).toHaveAttribute("aria-checked", "true");
    expect(within(form).getByLabelText("At")).toHaveValue("09:00");
    expect(within(form).getByRole("combobox", { name: "Time zone" })).toHaveValue("Europe/London");
    const what = within(form).getByRole("textbox", { name: "What to do" });
    expect(what).toHaveValue("Check the CI");
    fireEvent.change(what, { target: { value: "Check CI and fix it" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save routine" }));
    await waitFor(() => { expect(sent(c, "schedule.update")).toEqual([{ id: "r1", prompt: "Check CI and fix it" }]); });
    // Core can't read the words: plain words, the form stays.
    c.handle("schedule.update", () => ({ error: { code: "schedule_error", message: "Choose a valid future time or recurrence. Use an explicit UTC offset for an ambiguous local time." } }));
    fireEvent.click(within(menuOf(l, "Check CI")).getByRole("menuitem", { name: "Edit" }));
    const again = within(l).getByRole("group", { name: "Edit Check CI" });
    fireEvent.click(within(again).getByRole("button", { name: "Other words…" }));
    fireEvent.change(within(again).getByRole("textbox", { name: "Exact time words" }), { target: { value: "every monday at nine" } });
    fireEvent.click(within(again).getByRole("button", { name: "Save routine" }));
    expect(await within(again).findByText("Not saved: I couldn't read that time. Try “every weekday at 9”.")).toBeInTheDocument();
  });

  it("Esc closes the editor and gives the focus back to the row's More", async () => {
    open();
    const l = list(await how());
    await within(l).findByText("Check CI");
    fireEvent.click(within(menuOf(l, "Check CI")).getByRole("menuitem", { name: "Edit" }));
    const name = within(l).getByRole("textbox", { name: "Name" });
    fireEvent.keyDown(name, { key: "Escape" });
    expect(within(l).queryByRole("group", { name: "Edit Check CI" })).toBeNull();
    expect(within(l).getByRole("button", { name: "More for Check CI" })).toHaveFocus();
  });

  it("Cindro's page adds a routine: every day at a time, in a time zone", async () => {
    const { c } = open("/team/exec");
    const r = part(await how("Cindro"), "Routines");
    const opener = within(r).getByRole("button", { name: "Add a routine" });
    fireEvent.click(opener);
    expect(opener).toHaveAttribute("aria-expanded", "true");
    const form = within(r).getByRole("group", { name: "New routine" });
    const name = within(form).getByRole("textbox", { name: "Name" });
    expect(name).toHaveFocus();
    fireEvent.change(name, { target: { value: "Water plants" } });
    fireEvent.click(within(within(form).getByRole("radiogroup", { name: "When" })).getByRole("radio", { name: "Every day" }));
    fireEvent.change(within(form).getByLabelText("At"), { target: { value: "09:00" } });
    const zone = within(form).getByRole("combobox", { name: "Time zone" });
    const first = within(zone).getAllByRole("option")[0];
    expect(first?.textContent).toMatch(/^Here \(/);
    const values = within(zone).getAllByRole("option").map((o) => (o as HTMLOptionElement).value);
    expect(new Set(values).size).toBe(values.length);
    fireEvent.change(zone, { target: { value: "Europe/Paris" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "What to do" }), { target: { value: "Remind me to water" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add routine" }));
    await waitFor(() => {
      expect(sent(c, "schedule.create")).toEqual([{ name: "Water plants", cron: "0 9 * * *", tz: "Europe/Paris", prompt: "Remind me to water", enabled: true }]);
    });
    // A retried add is one routine: Core de-duplicates by the request id.
    expect(typeof c.seen("schedule.create")[0]?.request_id).toBe("string");
    await waitFor(() => { expect(opener).toHaveFocus(); });
  });

  it("weekdays, every N minutes and the exact words (under Other words…) become what Core reads", async () => {
    const { c } = open("/team/exec");
    const r = part(await how("Cindro"), "Routines");
    const add = async (pick: () => void) => {
      fireEvent.click(within(r).getByRole("button", { name: "Add a routine" }));
      const form = within(r).getByRole("group", { name: "New routine" });
      fireEvent.change(within(form).getByRole("textbox", { name: "Name" }), { target: { value: "R" } });
      fireEvent.change(within(form).getByRole("textbox", { name: "What to do" }), { target: { value: "do it" } });
      pick();
      fireEvent.click(within(form).getByRole("button", { name: "Add routine" }));
      await waitFor(() => { expect(within(r).queryByRole("group", { name: "New routine" })).toBeNull(); });
    };
    await add(() => {
      const form = within(r).getByRole("group", { name: "New routine" });
      fireEvent.click(within(form).getByRole("radio", { name: "Weekdays" }));
      fireEvent.change(within(form).getByLabelText("At"), { target: { value: "07:30" } });
    });
    await add(() => {
      const form = within(r).getByRole("group", { name: "New routine" });
      fireEvent.click(within(form).getByRole("radio", { name: "Every few minutes" }));
      fireEvent.change(within(form).getByRole("spinbutton", { name: "Minutes" }), { target: { value: "30" } });
    });
    await add(() => {
      const form = within(r).getByRole("group", { name: "New routine" });
      expect(within(form).queryByRole("radio", { name: "Exact" })).toBeNull();
      expect(within(form).queryByRole("textbox", { name: "Exact time words" })).toBeNull();
      fireEvent.click(within(form).getByRole("button", { name: "Other words…" }));
      const words = within(form).getByRole("textbox", { name: "Exact time words" });
      expect(words.getAttribute("placeholder") ?? "").not.toMatch(/\*/);
      fireEvent.change(words, { target: { value: "in 2h" } });
    });
    expect(sent(c, "schedule.create").map((p) => p.cron)).toEqual(["30 7 * * 1-5", "every 30m", "in 2h"]);
  });

  it("Core's schedule_error shows under the form and keeps it open", async () => {
    const c = core();
    c.handle("schedule.create", () => ({ error: { code: "schedule_error", message: "The schedule has no future occurrence. Choose a new time." } }));
    open("/team/exec", c);
    const r = part(await how("Cindro"), "Routines");
    fireEvent.click(within(r).getByRole("button", { name: "Add a routine" }));
    const form = within(r).getByRole("group", { name: "New routine" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Name" }), { target: { value: "Past" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "What to do" }), { target: { value: "x" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add routine" }));
    expect(await within(form).findByText("The schedule has no future occurrence. Choose a new time.")).toBeInTheDocument();
    expect(within(form).getByText("Not saved: I couldn't read that time. Try “every weekday at 9”.")).toBeInTheDocument();
  });

  it("a specialist's page has no Add; Tell Forge puts the words in Forge's chat", async () => {
    open();
    const r = part(await how(), "Routines");
    expect(within(r).queryByRole("button", { name: "Add a routine" })).toBeNull();
    expect(within(r).getByText("To give Forge a new routine, tell it in chat.")).toBeInTheDocument();
    fireEvent.click(within(r).getByRole("button", { name: "Tell Forge" }));
    expect(await screen.findByDisplayValue(/^Every weekday at 9, /)).toBeInTheDocument();
  });

  it("a link routine copies its secret on the host, inside the click, never showing it", async () => {
    const write = vi.fn<(items: { items: Record<string, Promise<Blob>> }[]) => Promise<void>>(() => Promise.resolve());
    class FakeItem {
      constructor(readonly items: Record<string, Promise<Blob>>) {}
    }
    vi.stubGlobal("ClipboardItem", FakeItem);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write } });
    const routines = [{ id: "r5", name: "On deploy", bot_id: "forge", cron: "webhook", prompt: "deploy", enabled: true, next_run: 0, kind: "job" }];
    const { c } = open("/team/forge", core({ routines }));
    const l = list(await how());
    expect(await within(l).findByText("Runs when its link is called")).toBeInTheDocument();
    fireEvent.click(within(menuOf(l, "On deploy")).getByRole("menuitem", { name: "Copy On deploy's secret" }));
    // The write starts in the click itself (WebKit allows the clipboard only inside the gesture).
    expect(write).toHaveBeenCalledTimes(1);
    const blob = await write.mock.calls[0]?.[0][0]?.items["text/plain"];
    expect(await blob?.text()).toBe("SECRET-TOKEN-123");
    expect(sent(c, "schedule.webhook_token")).toEqual([{ id: "r5" }]);
    expect(screen.queryByText(/SECRET-TOKEN-123/)).toBeNull();
    expect(await screen.findByRole("status", { name: /Secret copied/ })).toBeInTheDocument();
  });

  it("an empty secret is not copied and not called copied", async () => {
    const write = vi.fn((items: { items: Record<string, Promise<Blob>> }[]) => Promise.all(items.map((i) => i.items["text/plain"] ?? Promise.resolve(new Blob()))).then(() => undefined));
    vi.stubGlobal("ClipboardItem", class {
      constructor(readonly items: Record<string, Promise<Blob>>) {}
    });
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write } });
    const routines = [{ id: "r5", name: "On deploy", bot_id: "forge", cron: "webhook", prompt: "deploy", enabled: true, next_run: 0, kind: "job" }];
    const c = core({ routines });
    c.handle("schedule.webhook_token", () => ({ token: "", enabled: true }));
    open("/team/forge", c);
    const l = list(await how());
    await within(l).findByText("On deploy");
    fireEvent.click(within(menuOf(l, "On deploy")).getByRole("menuitem", { name: "Copy On deploy's secret" }));
    expect(await screen.findByRole("status", { name: "Nothing copied: this routine has no secret." })).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: /Secret copied/ })).toBeNull();
  });

  it("removing a link routine asks first; Keep it closes the menu and sends nothing", async () => {
    const routines = [{ id: "r5", name: "On deploy", bot_id: "forge", cron: "webhook", prompt: "deploy", enabled: true, next_run: 0, kind: "job" }];
    const { c } = open("/team/forge", core({ routines }));
    const l = list(await how());
    await within(l).findByText("On deploy");
    fireEvent.click(within(menuOf(l, "On deploy")).getByRole("menuitem", { name: "Remove" }));
    expect(within(l).getByText("This will: delete On deploy, and its link stops working.")).toBeInTheDocument();
    fireEvent.click(within(l).getByRole("button", { name: "Keep it" }));
    expect(within(l).queryByRole("menu")).toBeNull();
    expect(c.seen("schedule.remove")).toHaveLength(0);
    fireEvent.click(within(menuOf(l, "On deploy")).getByRole("menuitem", { name: "Remove" }));
    fireEvent.click(within(l).getByRole("button", { name: "Delete it" }));
    await waitFor(() => { expect(sent(c, "schedule.remove")).toEqual([{ id: "r5" }]); });
  });

  it("a remote desktop client gets no Copy secret", async () => {
    const routines = [{ id: "r5", name: "On deploy", bot_id: "forge", cron: "webhook", prompt: "deploy", enabled: true, next_run: 0, kind: "job" }];
    const c = core({ routines });
    open("/team/forge", c, new ClientLink(c, { outbox: memoryStore() }));
    const l = list(await how());
    await within(l).findByText("On deploy");
    expect(within(menuOf(l, "On deploy")).queryByRole("menuitem", { name: "Copy On deploy's secret" })).toBeNull();
  });
});

describe("Chief of staff (Cindro's page)", () => {
  async function chief(c: FakeCore = core()) {
    open("/team/exec", c);
    const tp = await how("Cindro");
    const cs = part(tp, "Chief of staff");
    return { c, cs };
  }
  /** Opens Chief of staff on one of its areas. */
  async function area(cs: HTMLElement, name: string) {
    fireEvent.click(await within(cs).findByRole("button", { name: "Open Chief of staff" }));
    fireEvent.click(within(within(cs).getByRole("tablist", { name: "Chief of staff" })).getByRole("tab", { name }));
    return within(cs).getByRole("tabpanel", { name });
  }

  it("shows one summary line, in this device's time format, then opens on one area at a time", async () => {
    const { cs } = await chief();
    expect(await within(cs).findByText(/^Briefing 8:00\sAM · Quiet 10:00\sPM–7:00\sAM · 1 VIP · 2 open loops$/)).toBeInTheDocument();
    fireEvent.click(within(cs).getByRole("button", { name: "Open Chief of staff" }));
    const tabs = within(cs).getByRole("tablist", { name: "Chief of staff" });
    expect(within(tabs).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Times", "VIPs", "Open loops", "Standing orders", "Alerts"]);
    expect(within(cs).getAllByRole("tabpanel")).toHaveLength(1);
    expect(within(cs).getByLabelText("Briefing at")).toHaveValue("08:00");
    expect(within(cs).queryByRole("textbox", { name: "Add a VIP" })).toBeNull();
  });

  it("when the briefing follows the end of quiet hours, the line says that time", async () => {
    const { cs } = await chief(core({ proactive: { briefing_follow_quiet: true, quiet_end: "06:30" } }));
    expect(await within(cs).findByText(/^Briefing 6:30\sAM · /)).toBeInTheDocument();
  });

  it("times save only what changed, and Undo puts them back, the briefing's link to quiet hours too", async () => {
    const { c, cs } = await chief(core({ proactive: { briefing_follow_quiet: true } }));
    const times = await area(cs, "Times");
    expect(within(times).queryByRole("button", { name: "Save times" })).toBeNull();
    expect(within(times).getByText("Briefing days")).toBeInTheDocument();
    expect(within(times).getByText("Who can break the quiet")).toBeInTheDocument();
    fireEvent.change(within(times).getByLabelText("Briefing at"), { target: { value: "07:30" } });
    fireEvent.change(within(times).getByLabelText("Quiet from"), { target: { value: "21:00" } });
    fireEvent.click(within(times).getByRole("button", { name: "Save times" }));
    await waitFor(() => { expect(sent(c, "proactive.set")).toEqual([{ briefing_time: "07:30", quiet_start: "21:00" }]); });
    const status = await screen.findByRole("status", { name: /Saved/ });
    fireEvent.click(within(status).getByRole("button", { name: "Undo" }));
    await waitFor(() => { expect(sent(c, "proactive.set")[1]).toEqual({ briefing_time: "08:00", quiet_start: "22:00", briefing_follow_quiet: true }); });
  });

  it("another change to the settings keeps the times you are editing", async () => {
    const { c, cs } = await chief();
    const times = await area(cs, "Times");
    fireEvent.change(within(times).getByLabelText("Quiet from"), { target: { value: "21:00" } });
    c.handle("proactive.get", () => ({ briefing_time: "08:00", briefing_days: "daily", quiet_start: "22:00", quiet_end: "07:00", tz: "Europe/London", vips: ["boss@x.com", "new@x.com"], break_quiet: "vips", alert_levels: {} }));
    act(() => { c.emit("proactive.changed", { what: "settings" }); });
    await within(cs).findByText(/2 VIPs/);
    expect(within(times).getByLabelText("Quiet from")).toHaveValue("21:00");
  });

  it("the time zone lists this device's zone first, once", async () => {
    const { cs } = await chief(core({ proactive: { tz: "" } }));
    const times = await area(cs, "Times");
    const zone = within(times).getByRole("combobox", { name: "Time zone" });
    const options = within(zone).getAllByRole("option");
    expect(options[0]?.textContent).toMatch(/^Here \(/);
    const values = options.map((o) => (o as HTMLOptionElement).value);
    expect(new Set(values).size).toBe(values.length);
  });

  it("VIPs: add one; a held add waits and keeps what you typed", async () => {
    const c = core();
    const { cs } = await chief(c);
    const vips = await area(cs, "VIPs");
    fireEvent.change(within(vips).getByRole("textbox", { name: "Add a VIP" }), { target: { value: "ceo@x.com" } });
    fireEvent.click(within(vips).getByRole("button", { name: "Add VIP" }));
    await waitFor(() => { expect(sent(c, "proactive.set")).toEqual([{ vips: ["boss@x.com", "ceo@x.com"] }]); });
    c.handle("proactive.set", () => ({ needs_approval: true, approval_id: "a9" }));
    fireEvent.change(within(vips).getByRole("textbox", { name: "Add a VIP" }), { target: { value: "cfo@x.com" } });
    fireEvent.click(within(vips).getByRole("button", { name: "Add VIP" }));
    expect(await within(vips).findByText("Waiting for your OK")).toBeInTheDocument();
    expect(within(vips).getByRole("textbox", { name: "Add a VIP" })).toHaveValue("cfo@x.com");
  });

  it("VIPs: removing one gives Undo; nothing else can change while it goes", async () => {
    const c = core({ proactive: { vips: ["a@x.com", "b@x.com"] } });
    c.handle("proactive.set", () => c.defer());
    const { cs } = await chief(c);
    const vips = await area(cs, "VIPs");
    fireEvent.click(await within(vips).findByRole("button", { name: "Remove a@x.com" }));
    expect(within(vips).getByRole("button", { name: "Remove b@x.com" })).toBeDisabled();
    expect(sent(c, "proactive.set")).toEqual([{ vips: ["b@x.com"] }]);
    act(() => { c.settle("proactive.set", { vips: ["b@x.com"] }); });
    c.handle("proactive.set", (p) => ({ ...p }));
    fireEvent.click(within(await screen.findByRole("status", { name: /Removed a@x.com/ })).getByRole("button", { name: "Undo" }));
    await waitFor(() => { expect(sent(c, "proactive.set")[1]).toEqual({ vips: ["a@x.com", "b@x.com"] }); });
  });

  it("open loops: add one with a due date, mark one done with Undo, drop one from its menu", async () => {
    const { c, cs } = await chief();
    const panel = await area(cs, "Open loops");
    const loops = within(panel).getByRole("list", { name: "Open loops" });
    await within(loops).findByText("Reply to Sam");
    fireEvent.change(within(panel).getByRole("textbox", { name: "New loop" }), { target: { value: "Send invoice" } });
    fireEvent.change(within(panel).getByLabelText("Due"), { target: { value: "2026-12-24" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Add loop" }));
    await waitFor(() => { expect(sent(c, "proactive.loops.add")).toEqual([{ title: "Send invoice", due_at: new Date(2026, 11, 24, 9, 0).getTime() }]); });
    fireEvent.click(within(loops).getByRole("button", { name: "Done: Reply to Sam" }));
    await waitFor(() => { expect(sent(c, "proactive.loops.close")).toEqual([{ id: 1, state: "done" }]); });
    fireEvent.click(within(await screen.findByRole("status", { name: /Marked Reply to Sam done/ })).getByRole("button", { name: "Undo" }));
    await waitFor(() => { expect(sent(c, "proactive.loops.add")[1]).toEqual({ title: "Reply to Sam" }); });
    fireEvent.click(within(menuOf(loops, "Book dentist")).getByRole("menuitem", { name: "Drop" }));
    await waitFor(() => { expect(sent(c, "proactive.loops.close")[1]).toEqual({ id: 2, state: "dropped" }); });
  });

  it("proactive.changed {loops} refetches the loops", async () => {
    const { c, cs } = await chief();
    const panel = await area(cs, "Open loops");
    await within(within(panel).getByRole("list", { name: "Open loops" })).findByText("Reply to Sam");
    const before = c.seen("proactive.loops.list").length;
    act(() => { c.emit("proactive.changed", { what: "loops" }); });
    await waitFor(() => { expect(c.seen("proactive.loops.list").length).toBeGreaterThan(before); });
  });

  it("a standing order is made pending, shows its exact words, then Allow waits for your OK", async () => {
    const { c, cs } = await chief();
    const panel = await area(cs, "Standing orders");
    fireEvent.click(within(panel).getByRole("button", { name: "New standing order" }));
    const form = within(panel).getByRole("group", { name: "New standing order" });
    expect(within(form).getByRole("textbox", { name: "Title" })).toHaveFocus();
    fireEvent.change(within(form).getByRole("textbox", { name: "Title" }), { target: { value: "Fix ready issues" } });
    fireEvent.click(within(form).getByRole("radio", { name: "Ready GitHub issues" }));
    fireEvent.change(within(form).getByRole("textbox", { name: "Repository" }), { target: { value: "me/app" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "What to do" }), { target: { value: "Fix each ready issue and open a PR." } });
    fireEvent.change(within(form).getByRole("spinbutton", { name: "Every (minutes)" }), { target: { value: "60" } });
    fireEvent.click(within(form).getByRole("button", { name: "Make order" }));
    await waitFor(() => {
      expect(sent(c, "proactive.orders.put")).toEqual([{ title: "Fix ready issues", kind: "ready_issue", repo: "me/app", instructions: "Fix each ready issue and open a PR.", every_min: 60 }]);
    });
    c.handle("proactive.orders.list", () => ({ orders: [{ id: "ord_1", title: "Fix ready issues", kind: "ready_issue", every_min: 60, instructions: "Fix each ready issue and open a PR.", repo: "me/app", state: "pending", approval_id: "", last_note: "Waiting for your approval." }] }));
    act(() => { c.emit("proactive.changed", { what: "orders" }); });
    const orders = within(panel).getByRole("list", { name: "Standing orders" });
    expect(await within(orders).findByText("Fix each ready issue and open a PR.")).toBeInTheDocument();
    expect(within(orders).getByText(/me\/app/)).toBeInTheDocument();
    // One state, said once.
    expect(within(orders).getAllByText(/Needs your OK|Waiting for your approval/)).toHaveLength(1);
    fireEvent.click(within(orders).getByRole("button", { name: "Allow Fix ready issues" }));
    await waitFor(() => { expect(sent(c, "proactive.orders.approve")).toEqual([{ id: "ord_1" }]); });
    expect(await within(orders).findByText("Waiting for your OK")).toBeInTheDocument();
    // A denied ask offers Allow again.
    act(() => { c.emit("approval.resolved", { approval_id: "a_ord", decision: "deny" }); });
    expect(await within(orders).findByRole("button", { name: "Allow Fix ready issues" })).toBeInTheDocument();
  });

  it("an order made too often is stopped in the form, in plain words", async () => {
    const { c, cs } = await chief();
    const panel = await area(cs, "Standing orders");
    fireEvent.click(within(panel).getByRole("button", { name: "New standing order" }));
    const form = within(panel).getByRole("group", { name: "New standing order" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Title" }), { target: { value: "Spam" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "What to do" }), { target: { value: "x" } });
    fireEvent.change(within(form).getByRole("spinbutton", { name: "Every (minutes)" }), { target: { value: "5" } });
    fireEvent.click(within(form).getByRole("button", { name: "Make order" }));
    expect(await within(form).findByText("At least every 15 minutes, and at most once a week.")).toBeInTheDocument();
    expect(c.seen("proactive.orders.put")).toHaveLength(0);
  });

  const FULL = { id: "ord_1", title: "Daily digest", kind: "ready_issue", every_min: 1440, instructions: "Sum up the day.", repo: "me/app", label: "agent-ready", trusted_logins: ["alice"], agent: "claude_code", mode: "plan", bot: "exec", max_per_day: 1, state: "active", approval_id: "ap_old", created: 1, last_run: 2, next_run: 3, last_note: "Approved." };
  const KEPT = { title: "Daily digest", kind: "ready_issue", every_min: 1440, instructions: "Sum up the day.", repo: "me/app", label: "agent-ready", trusted_logins: ["alice"], agent: "claude_code", mode: "plan", bot: "exec", max_per_day: 1 };

  it("editing an order sends the whole order with the edit (nothing widened) and needs a new OK", async () => {
    const { c, cs } = await chief(core({ orders: [FULL] }));
    const panel = await area(cs, "Standing orders");
    const orders = within(panel).getByRole("list", { name: "Standing orders" });
    await within(orders).findByText("Daily digest");
    fireEvent.click(within(menuOf(orders, "Daily digest")).getByRole("menuitem", { name: "Edit" }));
    fireEvent.change(within(orders).getByRole("textbox", { name: "What to do" }), { target: { value: "Sum up the day in 3 lines." } });
    fireEvent.click(within(orders).getByRole("button", { name: "Save order" }));
    await waitFor(() => { expect(sent(c, "proactive.orders.put")).toEqual([{ ...KEPT, id: "ord_1", instructions: "Sum up the day in 3 lines." }]); });
    expect(await within(orders).findByText("Changed. Needs your OK again.")).toBeInTheDocument();
  });

  it("editing a paused order says it needs a new OK too", async () => {
    const { cs } = await chief(core({ orders: [{ ...FULL, state: "paused" }] }));
    const panel = await area(cs, "Standing orders");
    const orders = within(panel).getByRole("list", { name: "Standing orders" });
    await within(orders).findByText("Daily digest");
    fireEvent.click(within(menuOf(orders, "Daily digest")).getByRole("menuitem", { name: "Edit" }));
    fireEvent.click(within(orders).getByRole("button", { name: "Save order" }));
    expect(await within(orders).findByText("Changed. Needs your OK again.")).toBeInTheDocument();
  });

  it("Remove → Undo puts the whole order back; an order already gone offers no Undo", async () => {
    const c = core({ orders: [FULL] });
    const { cs } = await chief(c);
    const panel = await area(cs, "Standing orders");
    const orders = within(panel).getByRole("list", { name: "Standing orders" });
    await within(orders).findByText("Daily digest");
    fireEvent.click(within(menuOf(orders, "Daily digest")).getByRole("menuitem", { name: "Remove" }));
    await waitFor(() => { expect(sent(c, "proactive.orders.remove")).toEqual([{ id: "ord_1" }]); });
    fireEvent.click(within(await screen.findByRole("status", { name: /Removed Daily digest\. It will need your OK again/ })).getByRole("button", { name: "Undo" }));
    await waitFor(() => { expect(sent(c, "proactive.orders.put")).toEqual([KEPT]); });
    c.handle("proactive.orders.remove", () => ({ ok: false }));
    fireEvent.click(within(menuOf(orders, "Daily digest")).getByRole("menuitem", { name: "Remove" }));
    expect(await within(orders).findByText("That order was already gone.")).toBeInTheDocument();
    // Undo took the first toast away; the second Remove raised none.
    expect(screen.queryAllByRole("status", { name: /Removed Daily digest/ })).toHaveLength(0);
  });

  it("an active order: Run now in the row; Pause in its menu", async () => {
    const c = core({ orders: [FULL] });
    const { cs } = await chief(c);
    const panel = await area(cs, "Standing orders");
    const orders = within(panel).getByRole("list", { name: "Standing orders" });
    expect(await within(orders).findByText(/^On · /)).toBeInTheDocument();
    fireEvent.click(within(orders).getByRole("button", { name: "Run Daily digest now" }));
    await waitFor(() => { expect(sent(c, "proactive.orders.run_now")).toEqual([{ id: "ord_1" }]); });
    fireEvent.click(within(menuOf(orders, "Daily digest")).getByRole("menuitem", { name: "Pause" }));
    await waitFor(() => { expect(sent(c, "proactive.orders.pause")).toEqual([{ id: "ord_1" }]); });
  });

  it("Alerts: each area's level is sent alone; a held change is not shown as done", async () => {
    const c = core();
    const { cs } = await chief(c);
    const panel = await area(cs, "Alerts");
    fireEvent.change(within(panel).getByRole("combobox", { name: "Mail" }), { target: { value: "off" } });
    await waitFor(() => { expect(sent(c, "proactive.set")).toEqual([{ alert_levels: { mail: "off" } }]); });
    c.handle("proactive.set", () => ({ needs_approval: true, approval_id: "a7" }));
    fireEvent.change(within(panel).getByRole("combobox", { name: "Calendar" }), { target: { value: "everything" } });
    expect(await within(panel).findByText("Waiting for your OK")).toBeInTheDocument();
    expect(within(panel).getByRole("combobox", { name: "Calendar" })).toHaveValue("urgent");
  });

  it("Alerts: sorting rules read in words; add one, remove one with Undo", async () => {
    const c = core({ rules: [{ id: 4, field: "sender", pattern: "bank.com", level: "alert" }] });
    const { cs } = await chief(c);
    const panel = await area(cs, "Alerts");
    const rules = within(panel).getByRole("list", { name: "Sorting rules" });
    expect(await within(rules).findByText("From “bank.com”: tell me at once")).toBeInTheDocument();
    fireEvent.change(within(panel).getByRole("combobox", { name: "When" }), { target: { value: "subject" } });
    fireEvent.change(within(panel).getByRole("textbox", { name: "Has" }), { target: { value: "invoice" } });
    fireEvent.change(within(panel).getByRole("combobox", { name: "Then" }), { target: { value: "brief" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Add rule" }));
    await waitFor(() => { expect(sent(c, "proactive.rules.set")).toEqual([{ field: "subject", pattern: "invoice", level: "brief" }]); });
    fireEvent.click(within(rules).getByRole("button", { name: "Remove the rule From “bank.com”: tell me at once" }));
    await waitFor(() => { expect(sent(c, "proactive.rules.remove")).toEqual([{ id: 4 }]); });
    fireEvent.click(within(await screen.findByRole("status", { name: /Removed a rule/ })).getByRole("button", { name: "Undo" }));
    await waitFor(() => { expect(sent(c, "proactive.rules.set")[1]).toEqual({ field: "sender", pattern: "bank.com", level: "alert" }); });
  });

  it("is not on a specialist's page", async () => {
    open();
    const tp = await how();
    expect(within(tp).queryByRole("region", { name: "Chief of staff" })).toBeNull();
  });
});

describe("More for a bot", () => {
  it("is a fold at the end, not a card; How it answers changes only on Enter or a click, with Undo", async () => {
    const { c } = open();
    const tp = await how();
    const more = within(tp).getByRole("button", { name: "More for Forge" });
    expect(more.closest("section[aria-labelledby]")).toBeNull();
    fireEvent.click(more);
    const g = within(tp).getByRole("radiogroup", { name: "How Forge answers" });
    const quick = within(g).getByRole("radio", { name: "Quick replies, hands off long work" });
    await waitFor(() => { expect(quick).toHaveAttribute("aria-checked", "true"); });
    fireEvent.keyDown(quick, { key: "ArrowRight" });
    expect(c.seen("bots.architecture.set")).toHaveLength(0);
    fireEvent.click(within(g).getByRole("radio", { name: "Does it all in one go" }));
    await waitFor(() => { expect(sent(c, "bots.architecture.set")).toEqual([{ id: "forge", architecture: "classic" }]); });
    fireEvent.click(within(await screen.findByRole("status", { name: /Changed how Forge answers/ })).getByRole("button", { name: "Undo" }));
    await waitFor(() => { expect(sent(c, "bots.architecture.set")[1]).toEqual({ id: "forge", architecture: "talker" }); });
  });

  it("Archive takes you back to the team with Undo, which restores the bot and brings you back", async () => {
    const { c, history } = open();
    const tp = await how();
    fireEvent.click(within(tp).getByRole("button", { name: "More for Forge" }));
    fireEvent.click(within(tp).getByRole("button", { name: "Archive Forge" }));
    await waitFor(() => { expect(sent(c, "bots.archive")).toEqual([{ id: "forge" }]); });
    await waitFor(() => { expect(history.location.pathname).toBe("/team"); });
    const status = await screen.findByRole("status", { name: /Archived Forge/ });
    fireEvent.click(within(status).getByRole("button", { name: "Undo" }));
    await waitFor(() => { expect(sent(c, "bots.restore")).toEqual([{ id: "forge" }]); });
    await waitFor(() => { expect(history.location.pathname).toBe("/team/forge"); });
  });

  it("Cindro's More has no Archive", async () => {
    open("/team/exec");
    const tp = await how("Cindro");
    fireEvent.click(within(tp).getByRole("button", { name: "More for Cindro" }));
    expect(within(tp).queryByRole("button", { name: "Archive Cindro" })).toBeNull();
  });
});

describe("on a phone (TierGate)", () => {
  it("a biometric change asks for the fingerprint; refusing sends nothing and says so", async () => {
    const c = core();
    const link = new PhoneLink(c, { outbox: memoryStore() });
    link.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    open("/team/forge", c, link);
    const look = part(await how(), "Look");
    fireEvent.click(within(look).getByRole("button", { name: "Change look" }));
    fireEvent.change(within(look).getByRole("textbox", { name: "Name" }), { target: { value: "Smith" } });
    fireEvent.click(within(look).getByRole("button", { name: "Save look" }));
    await waitFor(() => { expect(link.confirm).toHaveBeenCalledWith("Change Forge's look"); });
    expect(await within(look).findByText("Not changed: your fingerprint wasn't confirmed.")).toBeInTheDocument();
    expect(c.seen("bots.identity.set")).toHaveLength(0);
    fireEvent.click(within(look).getByRole("button", { name: "Save look" }));
    await waitFor(() => { expect(c.seen("bots.identity.set")).toHaveLength(1); });
  });

  /** Each P02 biometric call the phone can make from this tab, with the plain reason it asks with. */
  const CASES: { method: string; reason: string; on: string; act: () => Promise<void> }[] = [
    {
      method: "schedule.create",
      reason: "Add the routine Water plants",
      on: "/team/exec",
      act: async () => {
        const r = part(await how("Cindro"), "Routines");
        fireEvent.click(within(r).getByRole("button", { name: "Add a routine" }));
        const form = within(r).getByRole("group", { name: "New routine" });
        fireEvent.change(within(form).getByRole("textbox", { name: "Name" }), { target: { value: "Water plants" } });
        fireEvent.change(within(form).getByRole("textbox", { name: "What to do" }), { target: { value: "water" } });
        fireEvent.click(within(form).getByRole("button", { name: "Add routine" }));
      },
    },
    {
      method: "schedule.update",
      reason: "Change the routine Check CI",
      on: "/team/forge",
      act: async () => {
        const l = within(part(await how(), "Routines")).getByRole("list", { name: "Forge's routines" });
        await within(l).findByText("Check CI");
        fireEvent.click(within(menuOf(l, "Check CI")).getByRole("menuitem", { name: "Edit" }));
        fireEvent.change(within(l).getByRole("textbox", { name: "What to do" }), { target: { value: "new" } });
        fireEvent.click(within(l).getByRole("button", { name: "Save routine" }));
      },
    },
    {
      method: "profile.set",
      reason: "Change the Chat brain",
      on: "/team/forge",
      act: async () => {
        const brain = part(await how(), "Brain");
        fireEvent.click(within(brain).getByRole("button", { name: "Change brain" }));
        fireEvent.change(await within(within(brain).getByRole("tabpanel")).findByRole("combobox", { name: "Model" }), { target: { value: "x" } });
        fireEvent.click(within(brain).getByRole("button", { name: "Save brain" }));
      },
    },
    {
      method: "bots.stage.set",
      reason: "Change what Forge may do alone",
      on: "/team/forge",
      act: async () => {
        const st = part(await how(), "On its own");
        fireEvent.click(within(st).getByRole("button", { name: "Change what Forge may do alone" }));
        fireEvent.click(within(st).getByRole("radio", { name: "Just watch" }));
      },
    },
    {
      method: "proactive.set",
      reason: "Change Chief of staff",
      on: "/team/exec",
      act: async () => {
        const cs = part(await how("Cindro"), "Chief of staff");
        fireEvent.click(await within(cs).findByRole("button", { name: "Open Chief of staff" }));
        fireEvent.change(within(cs).getByLabelText("Quiet from"), { target: { value: "21:00" } });
        fireEvent.click(within(cs).getByRole("button", { name: "Save times" }));
      },
    },
  ];

  for (const k of CASES) {
    it(`${k.method} asks with a plain reason, and a refusal sends nothing`, async () => {
      const c = core();
      const link = new PhoneLink(c, { outbox: memoryStore() });
      link.confirm.mockResolvedValue(false);
      open(k.on, c, link);
      await k.act();
      await waitFor(() => { expect(link.confirm).toHaveBeenCalledWith(k.reason); });
      for (const [r] of link.confirm.mock.calls) expect(r).not.toMatch(/[a-z]\.[a-z]/);
      expect(c.seen(k.method)).toHaveLength(0);
    });
  }
});
