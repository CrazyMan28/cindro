/**
 * P02 a bot's "How it works" tab through the real app and a FakeCore shaped like a live jarvisd
 * (PLAN P02 build notes): look (Bot Studio), brain (Chat · Work · Phone), what it may do alone,
 * routines, Chief of staff (Cindro's page only), More, and the phone's fingerprint gate.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../app";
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

interface Opts {
  stage?: string;
  profiles?: Obj[];
  routines?: Obj[];
  proactive?: Obj;
  loops?: Obj[];
  orders?: Obj[];
  budgets?: Record<string, number>;
}

function core(opts: Opts = {}) {
  const c = new FakeCore();
  let stage = opts.stage ?? "supervised";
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
    voice_brain: { provider: "codex", model: "gpt-5.5", voice: "", source: "executive" },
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
  c.handle("checkin.list", () => ({ checkins: [] }));
  c.handle("briefing.list", () => ({ briefings: [] }));
  c.handle("proactive.get", () => ({ briefing_time: "08:00", briefing_days: "daily", quiet_start: "22:00", quiet_end: "07:00", tz: "Europe/London", vips: ["boss@x.com"], break_quiet: "vips", alert_levels: { mail: "important", calendar: "urgent", code: "important", jobs: "urgent" }, ...opts.proactive }));
  c.handle("proactive.set", (p) => ({ ...p }));
  c.handle("proactive.loops.list", () => ({ loops: opts.loops ?? [{ id: 1, title: "Reply to Sam", owner: "user", due_at: 0, state: "open" }, { id: 2, title: "Book dentist", owner: "user", due_at: 0, state: "open" }] }));
  c.handle("proactive.loops.add", () => ({ id: 3 }));
  c.handle("proactive.loops.close", () => ({ ok: true }));
  c.handle("proactive.rules.list", () => ({ rules: [] }));
  c.handle("proactive.orders.list", () => ({ orders: opts.orders ?? [] }));
  c.handle("proactive.orders.put", (p) => ({ ...p, id: p.id ?? "ord_1", state: "pending", approval_id: "", next_run: 0 }));
  c.handle("proactive.orders.approve", () => ({ state: "needs_approval", approval_id: "a_ord" }));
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
  return c;
}

class ClientLink extends FakeLink {
  override get role(): LinkRole {
    return "client";
  }
}

/** A phone whose Core marks `bots.identity.set` biometric, with a fingerprint prompt the test answers. */
class PhoneLink extends FakeLink {
  readonly confirm = vi.fn<(reason: string) => Promise<boolean>>();
  private readonly tier = new TierGate(new Map([["bots.identity.set", "biometric"]]), { role: "phone", confirm: (r) => this.confirm(r) });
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

function open(path = "/team/forge", c = core(), link?: FakeLink) {
  setWidth(1280);
  const l = link ?? new FakeLink(c, { outbox: memoryStore() });
  render(<App link={l} history={createMemoryHistory({ initialEntries: [path] })} />);
  return { c, link: l };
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

describe("the How it works tab (P02)", () => {
  it("is the panel's fourth tab, and End reaches it", async () => {
    open();
    const p = await screen.findByRole("region", { name: "Forge's panel" });
    const tabs = within(p).getAllByRole("tab").map((t) => t.textContent);
    expect(tabs).toEqual(["Activity", "Tasks", "Library", "How it works"]);
    const list = within(p).getByRole("tablist");
    fireEvent.keyDown(list, { key: "End" });
    expect(within(p).getByRole("tab", { name: "How it works" })).toHaveAttribute("aria-selected", "true");
    expect(within(p).getByRole("tab", { name: "How it works" })).toHaveFocus();
  });

  it("opens short: each part shows a line, and the editors stay folded", async () => {
    open();
    const tp = await how();
    for (const name of ["Look", "Brain", "On its own", "Routines"]) expect(part(tp, name)).toBeInTheDocument();
    expect(within(tp).queryByRole("region", { name: "Chief of staff" })).toBeNull();
    expect(within(tp).queryByRole("textbox", { name: "Name" })).toBeNull();
    expect(within(tp).queryByRole("tablist", { name: "Forge's brain" })).toBeNull();
    expect(within(tp).getAllByRole("button").length).toBeLessThanOrEqual(12);
  });
});

describe("Look (Bot Studio)", () => {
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

  it("See it plays the face through every state without saving anything", async () => {
    const { c } = open();
    const look = part(await how(), "Look");
    fireEvent.click(within(look).getByRole("button", { name: "Change look" }));
    const strip = within(look).getByRole("radiogroup", { name: "See it" });
    expect(within(strip).getAllByRole("radio")).toHaveLength(faceSpec.states.length);
    fireEvent.click(within(strip).getByRole("radio", { name: "Thinking" }));
    expect(within(look).getByRole("img", { name: /^Forge, Thinking/ })).toBeInTheDocument();
    fireEvent.click(within(strip).getByRole("radio", { name: "Paused" }));
    expect(within(look).getByRole("img", { name: /^Forge, Paused/ })).toBeInTheDocument();
    expect(c.seen("bots.identity.set")).toHaveLength(0);
  });

  it("Speaks with sets the bot's voice; Same as Cindro clears it", async () => {
    const { c } = open();
    const look = part(await how(), "Look");
    fireEvent.click(within(look).getByRole("button", { name: "Change look" }));
    const voice = within(look).getByRole("combobox", { name: "Speaks with" });
    await within(voice).findByRole("option", { name: "Paul" });
    fireEvent.change(voice, { target: { value: "paul" } });
    await waitFor(() => { expect(sent(c, "bots.voice.set")).toEqual([{ id: "forge", voice_id: "paul" }]); });
    fireEvent.change(voice, { target: { value: "" } });
    await waitFor(() => { expect(sent(c, "bots.voice.set")[1]).toEqual({ id: "forge", voice_id: "" }); });
    expect(within(voice).getByRole("option", { name: "Same as Cindro" })).toBeInTheDocument();
  });
});

describe("Brain (Chat · Work · Phone)", () => {
  it("the line says what the bot thinks with; Chat saves this bot's own Brain", async () => {
    const { c } = open();
    const brain = part(await how(), "Brain");
    expect(within(brain).getByText(/Uses the default · gpt-5\.5/)).toBeInTheDocument();
    fireEvent.click(within(brain).getByRole("button", { name: "Change brain" }));
    const tabs = within(brain).getByRole("tablist", { name: "Forge's brain" });
    expect(within(tabs).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Chat", "Work", "Phone"]);
    const tp = within(brain).getByRole("tabpanel");
    fireEvent.change(await within(tp).findByRole("combobox", { name: "Service" }), { target: { value: "claude" } });
    fireEvent.change(within(tp).getByRole("textbox", { name: "Model" }), { target: { value: "sonnet-4" } });
    fireEvent.change(within(tp).getByRole("combobox", { name: "Effort" }), { target: { value: "high" } });
    fireEvent.click(within(tp).getByRole("button", { name: "Save brain" }));
    await waitFor(() => {
      expect(sent(c, "profile.set")).toEqual([{ profile: { role_key: "agent:forge", provider: "claude", model: "sonnet-4", effort: "high" } }]);
    });
  });

  it("Effort lists only the service's own efforts, and is gone for a service without any", async () => {
    open();
    const brain = part(await how(), "Brain");
    fireEvent.click(within(brain).getByRole("button", { name: "Change brain" }));
    const tp = within(brain).getByRole("tabpanel");
    fireEvent.change(await within(tp).findByRole("combobox", { name: "Service" }), { target: { value: "api:openai" } });
    const effort = within(tp).getByRole("combobox", { name: "Effort" });
    expect(within(effort).getAllByRole("option").map((o) => (o as HTMLOptionElement).value).filter(Boolean)).toEqual(["minimal", "low", "medium", "high"]);
    fireEvent.change(within(tp).getByRole("combobox", { name: "Service" }), { target: { value: "api:gemini" } });
    expect(within(tp).queryByRole("combobox", { name: "Effort" })).toBeNull();
  });

  it("Work is shared by every bot and saves the shared key", async () => {
    const { c } = open();
    const brain = part(await how(), "Brain");
    fireEvent.click(within(brain).getByRole("button", { name: "Change brain" }));
    fireEvent.click(within(brain).getByRole("tab", { name: "Work" }));
    const tp = within(brain).getByRole("tabpanel");
    expect(within(tp).getByText("Shared by every bot")).toBeInTheDocument();
    const model = await within(tp).findByRole("textbox", { name: "Model" });
    expect(model).toHaveValue("sonnet");
    fireEvent.change(model, { target: { value: "opus" } });
    fireEvent.click(within(tp).getByRole("button", { name: "Save brain" }));
    await waitFor(() => {
      expect(sent(c, "profile.set")).toEqual([{ profile: { role_key: "worker.default", provider: "claude", model: "opus", effort: "medium" } }]);
    });
  });

  it("Use default removes this bot's own Brain", async () => {
    const { c } = open("/team/forge", core({ profiles: [...PROFILES.profiles, { role_key: "agent:forge", provider: "claude", model: "opus", effort: "high", fallback: [] }] }));
    const brain = part(await how(), "Brain");
    expect(await within(brain).findByText(/opus/)).toBeInTheDocument();
    fireEvent.click(within(brain).getByRole("button", { name: "Change brain" }));
    fireEvent.click(within(within(brain).getByRole("tabpanel")).getByRole("button", { name: "Use default" }));
    await waitFor(() => { expect(sent(c, "profile.remove")).toEqual([{ role_key: "agent:forge" }]); });
  });

  it("Test shows Core's words from profile.test.result", async () => {
    const { c } = open();
    const brain = part(await how(), "Brain");
    fireEvent.click(within(brain).getByRole("button", { name: "Change brain" }));
    const tp = within(brain).getByRole("tabpanel");
    fireEvent.change(await within(tp).findByRole("combobox", { name: "Service" }), { target: { value: "chatgpt" } });
    fireEvent.change(within(tp).getByRole("textbox", { name: "Model" }), { target: { value: "gpt-5.5" } });
    fireEvent.click(within(tp).getByRole("button", { name: "Test" }));
    await waitFor(() => { expect(sent(c, "profile.test")).toEqual([{ provider: "chatgpt", model: "gpt-5.5" }]); });
    expect(await within(tp).findByText("Testing…")).toBeInTheDocument();
    act(() => { c.emit("profile.test.result", { provider: "chatgpt", model: "gpt-5.5", ok: false, detail: "Sign in with ChatGPT on this inference host first." }); });
    expect(await within(tp).findByText("Sign in with ChatGPT on this inference host first.")).toBeInTheDocument();
  });

  it("an unsupported model shows Core's reason and Use anyway sends force", async () => {
    const c = core();
    let first = true;
    c.handle("profile.set", () => {
      if (first) {
        first = false;
        return { error: { code: "unsupported", message: "sonnet-9 isn't in the claude catalog" } };
      }
      return { ok: true, warning: "sonnet-9 isn't in the claude catalog" };
    });
    open("/team/forge", c);
    const brain = part(await how(), "Brain");
    fireEvent.click(within(brain).getByRole("button", { name: "Change brain" }));
    const tp = within(brain).getByRole("tabpanel");
    fireEvent.change(await within(tp).findByRole("combobox", { name: "Service" }), { target: { value: "claude" } });
    fireEvent.change(within(tp).getByRole("textbox", { name: "Model" }), { target: { value: "sonnet-9" } });
    fireEvent.click(within(tp).getByRole("button", { name: "Save brain" }));
    expect(await within(tp).findByText("sonnet-9 isn't in the claude catalog")).toBeInTheDocument();
    fireEvent.click(within(tp).getByRole("button", { name: "Use anyway" }));
    await waitFor(() => {
      expect(sent(c, "profile.set")[1]).toEqual({ profile: { role_key: "agent:forge", provider: "claude", model: "sonnet-9", effort: "" }, force: true });
    });
  });

  it("a held change waits for your OK and is not shown as done", async () => {
    const c = core();
    c.handle("profile.set", () => ({ needs_approval: true, pending_approval: true, applied: false, state: "awaiting_authorization", approval_id: "a1" }));
    open("/team/forge", c);
    const brain = part(await how(), "Brain");
    fireEvent.click(within(brain).getByRole("button", { name: "Change brain" }));
    const tp = within(brain).getByRole("tabpanel");
    fireEvent.change(await within(tp).findByRole("textbox", { name: "Model" }), { target: { value: "gpt-6" } });
    fireEvent.click(within(tp).getByRole("button", { name: "Save brain" }));
    expect(await within(tp).findByText("Waiting for your OK")).toBeInTheDocument();
    expect(within(brain).queryByText(/gpt-6/, { selector: "p" })).toBeNull();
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
  const group = (tp: HTMLElement) => within(part(tp, "On its own")).getByRole("radiogroup", { name: "What Forge may do alone" });

  it("lowering applies at once", async () => {
    const { c } = open();
    const g = group(await how());
    expect(within(g).getByRole("radio", { name: "Ask first" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(within(g).getByRole("radio", { name: "Just watch" }));
    await waitFor(() => { expect(sent(c, "bots.stage.set")).toEqual([{ id: "forge", stage: "observe" }]); });
    act(() => { c.emit("bots.changed", { id: "forge" }); });
    await waitFor(() => { expect(within(g).getByRole("radio", { name: "Just watch" })).toHaveAttribute("aria-checked", "true"); });
  });

  it("raising waits for your OK, then lands when Core applies it", async () => {
    const c = core({ stage: "observe" });
    c.handle("bots.stage.set", () => ({ approval_id: "a2", state: "needs_approval" }));
    open("/team/forge", c);
    const tp = await how();
    const g = group(tp);
    fireEvent.click(within(g).getByRole("radio", { name: "Same as the team" }));
    expect(await within(part(tp, "On its own")).findByText("Waiting for your OK")).toBeInTheDocument();
    expect(within(g).getByRole("radio", { name: "Just watch" })).toHaveAttribute("aria-checked", "true");
    c.handle("bots.list", () => ({ bots: bots("inherit") }));
    act(() => { c.emit("bots.changed", { id: "forge" }); });
    await waitFor(() => { expect(within(g).getByRole("radio", { name: "Same as the team" })).toHaveAttribute("aria-checked", "true"); });
    expect(within(part(tp, "On its own")).queryByText("Waiting for your OK")).toBeNull();
  });

  it("Core's host-security hold reads the same", async () => {
    const c = core();
    c.handle("bots.stage.set", () => ({ needs_approval: true, pending_approval: true, applied: false, approval_id: "a3" }));
    open("/team/forge", c);
    const tp = await how();
    fireEvent.click(within(group(tp)).getByRole("radio", { name: "Just watch" }));
    expect(await within(part(tp, "On its own")).findByText("Waiting for your OK")).toBeInTheDocument();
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

  it("Cindro's page lists the routines with no bot, still without the briefing", async () => {
    open("/team/exec");
    const l = list(await how("Cindro"), "Cindro");
    await within(l).findByText("Tidy downloads");
    expect(within(l).queryByText("Daily briefing")).toBeNull();
    expect(within(l).queryByText("Check CI")).toBeNull();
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

  it("Run now starts it, and says so when STOP holds it", async () => {
    const c = core();
    open("/team/forge", c);
    const l = list(await how());
    fireEvent.click(await within(l).findByRole("button", { name: "Run Check CI now" }));
    await waitFor(() => { expect(sent(c, "schedule.run_now")).toEqual([{ id: "r1" }]); });
    expect(await screen.findByRole("status", { name: /Check CI started/ })).toBeInTheDocument();
    c.handle("schedule.run_now", () => ({ ok: false, session_id: "" }));
    fireEvent.click(within(l).getByRole("button", { name: "Run Check CI now" }));
    expect(await screen.findByRole("status", { name: /Couldn't run Check CI/ })).toBeInTheDocument();
  });

  it("Remove gives Undo, which makes the routine again", async () => {
    const { c } = open();
    const l = list(await how());
    fireEvent.click(await within(l).findByRole("button", { name: "More for Check CI" }));
    fireEvent.click(within(l).getByRole("button", { name: "Remove" }));
    await waitFor(() => { expect(sent(c, "schedule.remove")).toEqual([{ id: "r1" }]); });
    const status = await screen.findByRole("status", { name: /Removed Check CI/ });
    fireEvent.click(within(status).getByRole("button", { name: "Undo" }));
    await waitFor(() => {
      expect(sent(c, "schedule.create")).toEqual([{ name: "Check CI", cron: "0 9 * * *", prompt: "Check the CI", tz: "Europe/London", enabled: true }]);
    });
  });

  it("Edit saves the new words", async () => {
    const { c } = open();
    const l = list(await how());
    fireEvent.click(await within(l).findByRole("button", { name: "More for Check CI" }));
    fireEvent.click(within(l).getByRole("button", { name: "Edit" }));
    const what = within(l).getByRole("textbox", { name: "What to do" });
    expect(what).toHaveValue("Check the CI");
    fireEvent.change(what, { target: { value: "Check CI and fix it" } });
    fireEvent.click(within(l).getByRole("button", { name: "Save routine" }));
    await waitFor(() => {
      expect(sent(c, "schedule.update")).toEqual([{ id: "r1", name: "Check CI", cron: "0 9 * * *", prompt: "Check CI and fix it" }]);
    });
  });

  it("Cindro's page adds a routine: every day at a time, in a time zone", async () => {
    const { c } = open("/team/exec");
    const r = part(await how("Cindro"), "Routines");
    fireEvent.click(within(r).getByRole("button", { name: "Add a routine" }));
    const form = within(r).getByRole("group", { name: "New routine" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Name" }), { target: { value: "Water plants" } });
    fireEvent.click(within(within(form).getByRole("radiogroup", { name: "When" })).getByRole("radio", { name: "Every day" }));
    fireEvent.change(within(form).getByLabelText("At"), { target: { value: "09:00" } });
    fireEvent.change(within(form).getByRole("combobox", { name: "Time zone" }), { target: { value: "Europe/Paris" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "What to do" }), { target: { value: "Remind me to water" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add routine" }));
    await waitFor(() => {
      expect(sent(c, "schedule.create")).toEqual([{ name: "Water plants", cron: "0 9 * * *", tz: "Europe/Paris", prompt: "Remind me to water", enabled: true }]);
    });
    // A retried add is one routine: Core de-duplicates by the request id.
    expect(typeof c.seen("schedule.create")[0]?.request_id).toBe("string");
  });

  it("weekdays, every N minutes and the exact words become what Core reads", async () => {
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
      fireEvent.click(within(form).getByRole("radio", { name: "Exact" }));
      fireEvent.change(within(form).getByRole("textbox", { name: "Exact time words" }), { target: { value: "in 2h" } });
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
  });

  it("a specialist's page has no Add; it says to tell the bot in chat", async () => {
    open();
    const r = part(await how(), "Routines");
    expect(within(r).queryByRole("button", { name: "Add a routine" })).toBeNull();
    expect(within(r).getByText("To give Forge a new routine, tell it in chat.")).toBeInTheDocument();
  });

  it("a link routine copies its secret on the host, never showing it", async () => {
    const write = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: write } });
    const routines = [{ id: "r5", name: "On deploy", bot_id: "forge", cron: "webhook", prompt: "deploy", enabled: true, next_run: 0, kind: "job" }];
    const { c } = open("/team/forge", core({ routines }));
    const l = list(await how());
    expect(await within(l).findByText("Runs when its link is called")).toBeInTheDocument();
    fireEvent.click(within(l).getByRole("button", { name: "Copy On deploy's secret" }));
    await waitFor(() => { expect(write).toHaveBeenCalledWith("SECRET-TOKEN-123"); });
    expect(sent(c, "schedule.webhook_token")).toEqual([{ id: "r5" }]);
    expect(screen.queryByText(/SECRET-TOKEN-123/)).toBeNull();
    expect(await screen.findByRole("status", { name: /Secret copied/ })).toBeInTheDocument();
  });

  it("a remote desktop client gets no Copy secret", async () => {
    const routines = [{ id: "r5", name: "On deploy", bot_id: "forge", cron: "webhook", prompt: "deploy", enabled: true, next_run: 0, kind: "job" }];
    const c = core({ routines });
    open("/team/forge", c, new ClientLink(c, { outbox: memoryStore() }));
    const l = list(await how());
    await within(l).findByText("On deploy");
    expect(within(l).queryByRole("button", { name: "Copy On deploy's secret" })).toBeNull();
  });
});

describe("Chief of staff (Cindro's page)", () => {
  async function chief(c = core()) {
    open("/team/exec", c);
    const tp = await how("Cindro");
    const cs = part(tp, "Chief of staff");
    return { c, cs };
  }

  it("shows one summary line, then opens", async () => {
    const { cs } = await chief();
    expect(await within(cs).findByText("Briefing 08:00 · Quiet 22:00–07:00 · 1 VIP · 2 open loops")).toBeInTheDocument();
    fireEvent.click(within(cs).getByRole("button", { name: "Open Chief of staff" }));
    expect(within(cs).getByLabelText("Briefing at")).toHaveValue("08:00");
  });

  it("times save only what changed, and Undo puts them back", async () => {
    const { c, cs } = await chief();
    fireEvent.click(await within(cs).findByRole("button", { name: "Open Chief of staff" }));
    fireEvent.change(within(cs).getByLabelText("Briefing at"), { target: { value: "07:30" } });
    fireEvent.change(within(cs).getByLabelText("Quiet from"), { target: { value: "21:00" } });
    fireEvent.click(within(cs).getByRole("button", { name: "Save times" }));
    await waitFor(() => { expect(sent(c, "proactive.set")).toEqual([{ briefing_time: "07:30", quiet_start: "21:00" }]); });
    const status = await screen.findByRole("status", { name: /Saved/ });
    fireEvent.click(within(status).getByRole("button", { name: "Undo" }));
    await waitFor(() => { expect(sent(c, "proactive.set")[1]).toEqual({ briefing_time: "08:00", quiet_start: "22:00" }); });
  });

  it("VIPs add to the list", async () => {
    const { c, cs } = await chief();
    fireEvent.click(await within(cs).findByRole("button", { name: "Open Chief of staff" }));
    fireEvent.change(within(cs).getByRole("textbox", { name: "Add a VIP" }), { target: { value: "ceo@x.com" } });
    fireEvent.click(within(cs).getByRole("button", { name: "Add VIP" }));
    await waitFor(() => { expect(sent(c, "proactive.set")).toEqual([{ vips: ["boss@x.com", "ceo@x.com"] }]); });
  });

  it("open loops: add one, mark one done", async () => {
    const { c, cs } = await chief();
    fireEvent.click(await within(cs).findByRole("button", { name: "Open Chief of staff" }));
    const loops = within(cs).getByRole("list", { name: "Open loops" });
    await within(loops).findByText("Reply to Sam");
    fireEvent.change(within(cs).getByRole("textbox", { name: "New loop" }), { target: { value: "Send invoice" } });
    fireEvent.click(within(cs).getByRole("button", { name: "Add loop" }));
    await waitFor(() => { expect(sent(c, "proactive.loops.add")).toEqual([{ title: "Send invoice" }]); });
    fireEvent.click(within(loops).getByRole("button", { name: "Done: Reply to Sam" }));
    await waitFor(() => { expect(sent(c, "proactive.loops.close")).toEqual([{ id: 1, state: "done" }]); });
  });

  it("proactive.changed {loops} refetches the loops", async () => {
    const { c, cs } = await chief();
    fireEvent.click(await within(cs).findByRole("button", { name: "Open Chief of staff" }));
    await within(within(cs).getByRole("list", { name: "Open loops" })).findByText("Reply to Sam");
    const before = c.seen("proactive.loops.list").length;
    act(() => { c.emit("proactive.changed", { what: "loops" }); });
    await waitFor(() => { expect(c.seen("proactive.loops.list").length).toBeGreaterThan(before); });
  });

  it("a standing order is made pending, then Allow waits for your OK with its exact words", async () => {
    const { c, cs } = await chief();
    fireEvent.click(await within(cs).findByRole("button", { name: "Open Chief of staff" }));
    fireEvent.click(within(cs).getByRole("button", { name: "New standing order" }));
    const form = within(cs).getByRole("group", { name: "New standing order" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Title" }), { target: { value: "Fix ready issues" } });
    fireEvent.click(within(form).getByRole("radio", { name: "Ready GitHub issues" }));
    fireEvent.change(within(form).getByRole("textbox", { name: "Repository" }), { target: { value: "me/app" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "What to do" }), { target: { value: "Fix each ready issue and open a PR." } });
    fireEvent.change(within(form).getByRole("spinbutton", { name: "Every (minutes)" }), { target: { value: "60" } });
    fireEvent.click(within(form).getByRole("button", { name: "Make order" }));
    await waitFor(() => {
      expect(sent(c, "proactive.orders.put")).toEqual([{ title: "Fix ready issues", kind: "ready_issue", repo: "me/app", instructions: "Fix each ready issue and open a PR.", every_min: 60 }]);
    });
    c.handle("proactive.orders.list", () => ({ orders: [{ id: "ord_1", title: "Fix ready issues", kind: "ready_issue", every_min: 60, instructions: "Fix each ready issue and open a PR.", repo: "me/app", state: "pending", approval_id: "", last_note: "" }] }));
    act(() => { c.emit("proactive.changed", { what: "orders" }); });
    const orders = within(cs).getByRole("list", { name: "Standing orders" });
    fireEvent.click(await within(orders).findByRole("button", { name: "Allow Fix ready issues" }));
    await waitFor(() => { expect(sent(c, "proactive.orders.approve")).toEqual([{ id: "ord_1" }]); });
    expect(await within(orders).findByText("Waiting for your OK")).toBeInTheDocument();
  });

  it("editing an active order sends it back for a new OK", async () => {
    const order = { id: "ord_1", title: "Daily digest", kind: "prompt", every_min: 1440, instructions: "Sum up the day.", state: "active", approval_id: "", last_note: "" };
    const { c, cs } = await chief(core({ orders: [order] }));
    fireEvent.click(await within(cs).findByRole("button", { name: "Open Chief of staff" }));
    const orders = within(cs).getByRole("list", { name: "Standing orders" });
    fireEvent.click(await within(orders).findByRole("button", { name: "Edit Daily digest" }));
    fireEvent.change(within(orders).getByRole("textbox", { name: "What to do" }), { target: { value: "Sum up the day in 3 lines." } });
    fireEvent.click(within(orders).getByRole("button", { name: "Save order" }));
    await waitFor(() => {
      expect(sent(c, "proactive.orders.put")).toEqual([{ id: "ord_1", title: "Daily digest", kind: "prompt", instructions: "Sum up the day in 3 lines.", every_min: 1440 }]);
    });
    expect(await within(orders).findByText("Changed. Needs your OK again.")).toBeInTheDocument();
  });

  it("is not on a specialist's page", async () => {
    open();
    const tp = await how();
    expect(within(tp).queryByRole("region", { name: "Chief of staff" })).toBeNull();
  });
});

describe("More for a bot", () => {
  it("How it answers switches between Talker and Classic", async () => {
    const { c } = open();
    const tp = await how();
    fireEvent.click(within(tp).getByRole("button", { name: "More for Forge" }));
    const g = within(tp).getByRole("radiogroup", { name: "How Forge answers" });
    await waitFor(() => { expect(within(g).getByRole("radio", { name: "Talker" })).toHaveAttribute("aria-checked", "true"); });
    fireEvent.click(within(g).getByRole("radio", { name: "Classic" }));
    await waitFor(() => { expect(sent(c, "bots.architecture.set")).toEqual([{ id: "forge", architecture: "classic" }]); });
  });

  it("Archive gives Undo, which restores the bot; Cindro has no Archive", async () => {
    const { c } = open();
    const tp = await how();
    fireEvent.click(within(tp).getByRole("button", { name: "More for Forge" }));
    fireEvent.click(within(tp).getByRole("button", { name: "Archive Forge" }));
    await waitFor(() => { expect(sent(c, "bots.archive")).toEqual([{ id: "forge" }]); });
    const status = await screen.findByRole("status", { name: /Archived Forge/ });
    fireEvent.click(within(status).getByRole("button", { name: "Undo" }));
    await waitFor(() => { expect(sent(c, "bots.restore")).toEqual([{ id: "forge" }]); });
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
});
