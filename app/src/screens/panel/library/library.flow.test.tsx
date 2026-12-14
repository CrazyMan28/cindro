/**
 * P08: a bot's Library (Memory, Skills, / commands) and the chat's Memory chip, through the real
 * app and a FakeCore shaped like a live jarvisd (PLAN P08 build notes). Nothing about a memory or
 * a skill is held; Core's error messages hold paths, so the app words each code itself.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../../app";
import { FakeCore, FakeLink } from "../../../protocol/link/FakeLink";
import { memoryStore } from "../../../protocol/outbox";

type Obj = Record<string, unknown>;

const BOTS: Obj[] = [
  { id: "exec", name: "Cindro", kind: "executive", standing_session_id: "s_exec", face: { body: "blob", colour: "#E8EAED", state: "idle" } },
  { id: "forge", name: "Forge", kind: "specialist", standing_session_id: "s_forge", face: { body: "orb", colour: "#7FB3FF", state: "idle" } },
];

const MEM = (id: string, text: string, more: Obj = {}): Obj => ({
  id, text, tags: [], created: 1_700_000_000_000, updated: 1_700_000_000_000, kind: "fact", layer: "semantic", domain: "",
  owner: "forge", shared: true, pinned: false, state: "active", provenance: "user", confidence: 1, source_ref: "s_forge", ...more,
});

const SKILL = (name: string, more: Obj = {}): Obj => ({
  name, group: "self", description: "", tags: [], self_authored: true, path: `/home/sam/.local/share/jarvis/skills/self/${name}/SKILL.md`,
  use_count: 0, last_used_at: 0, pinned: false, ...more,
});

/** Core's skills.invoke message (SkillStore::invocationMessage): it names the skill's folder. */
const invokeMessage = (name: string, args = "") =>
  `[SKILL INVOKED] The user ran the "${name}" skill. Read it IN FULL below and FOLLOW / APPLY it now as your instructions for this task — actually do what it says (don't just acknowledge it)${args ? ` with args: ${args}` : ""}.\n` +
  `Purpose: Plans a project\nSkill directory (you may read/run files in it): /home/sam/.local/share/jarvis/skills/builtin/${name}\n\n` +
  `───── BEGIN SKILL: ${name} ─────\n# Plan\n───── END SKILL ─────`;

interface Opts {
  memories?: Obj[];
  skills?: Obj[];
  archived?: Obj[];
  commands?: Obj[];
  detail?: string;
}

function core(opts: Opts = {}) {
  const c = new FakeCore();
  let memories = opts.memories ?? [];
  c.handle("ping", () => ({ pong: true }));
  c.handle("session.subscribe", (p) => ({ subscribed: p.session_ids }));
  c.handle("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
  c.handle("bots.list", () => ({ bots: BOTS }));
  c.handle("bots.standing", (p) => ({ bot_id: p.id, session_id: `s_${String(p.id)}` }));
  c.handle("bots.panel", (p) => ({
    bot: BOTS.find((b) => b.id === p.id) ?? { id: p.id },
    standing_session_id: `s_${String(p.id)}`,
    activity: { label: "Idle" },
    computer: { state: "none" },
    tasks: [],
    library: { files: [], root: "", memories: 0, skills: [] },
    voice_brain: { provider: "codex", model: "gpt-5.5", voice: "" },
    suggestions: [],
  }));
  c.handle("jobs.list", () => ({ jobs: [] }));
  c.handle("approval.pending", () => ({ approvals: [] }));
  c.handle("question.list", () => ({ questions: [] }));
  c.handle("phone.calls.list", () => ({ live: [] }));
  c.handle("agents.running", () => ({ agents: [] }));
  c.handle("ui.prefs.get", () => ({ boot: true, pins: [], rev: 1, detail: opts.detail ?? "simple" }));
  c.handle("ui.prefs.set", (p) => ({ ...p, rev: 2 }));
  c.handle("session.history", (p) => ({ events: [], session: { id: p.session_id, model: "big-model", brain: "api", state: "idle" }, last_seq: -1 }));
  c.handle("session.send", () => ({ ok: true }));
  c.handle("devices.overview", () => ({ devices: [] }));
  c.handle("mode.get_active", () => ({ mode: "normal" }));
  c.handle("schedule.list", () => ({ schedules: [] }));
  c.handle("checkin.list", () => ({ checkins: [] }));
  c.handle("onboarding.get", () => ({ done: true, objectives: {} }));
  c.handle("ui.manifest.get", () => ({ commands: [] }));
  c.handle("plan.status", () => ({ active: false }));
  c.handle("recovery_pin.status", () => ({ set: false, locked_until: 0, usable: true, approval_phones: [] }));
  c.handle("action.list", () => ({ actions: [], metrics: {} }));
  c.handle("task.list", () => ({ tasks: [] }));
  c.handle("ledger.list", () => ({ holds: [] }));
  c.handle("notes.list", () => ({ notes: [], size: 0, max: 16000, version: "v" }));
  c.handle("workspace.list", (p) => ({ roots: [{ id: `primary-${String(p.bot)}`, name: "Forge", owner: p.bot, owner_access: "read_write" }] }));
  c.handle("workspace.manifest", () => ({ root: "/w", files: [], truncated: false, skipped: [] }));
  // memory
  c.handle("memory.list", () => ({ memories }));
  c.handle("memory.search", () => ({ memories: [] }));
  c.handle("memory.add", (p) => {
    const id = `mem_${String(memories.length + 1)}`;
    memories = [MEM(id, String(p.text)), ...memories];
    return { id };
  });
  c.handle("memory.edit", (p) => {
    memories = memories.map((m) => (m.id === p.id ? { ...m, text: p.text } : m));
    return { ok: true, id: p.id };
  });
  c.handle("memory.supersede", (p) => {
    memories = memories.map((m) => (m.id === p.id ? MEM("mem_new", String(p.text)) : m));
    return { id: "mem_new", superseded: p.id };
  });
  c.handle("memory.revisions", () => ({ revisions: [{ memory_id: "m1", text: "Likes milk", tags: "", at: 1_699_000_000_000, by: "user", reason: "", kind: "edit" }] }));
  c.handle("memory.pin", () => ({ ok: true }));
  c.handle("memory.share", () => ({ ok: true }));
  c.handle("memory.remove", (p) => {
    memories = memories.filter((m) => m.id !== p.id);
    return { ok: true, traces: 0 };
  });
  c.handle("memory.usage", () => ({ session_id: "s_forge", usage: [] }));
  c.handle("context.budget", () => ({ session_id: "s_forge", window: 200_000, percent: 0, used_tokens: 0, memory_tokens: 0, compactions: 0 }));
  c.handle("memory.compactions", () => ({ compactions: [] }));
  c.handle("memory.timeline", () => ({ episodes: [] }));
  // skills
  c.handle("skills.list", () => ({ skills: opts.skills ?? [] }));
  c.handle("skills.list_archived", () => ({ skills: opts.archived ?? [] }));
  c.handle("skills.get", (p) => ({
    frontmatter: { name: p.name, description: "Plans a project", tags: ["work"], group: "builtin", self_authored: false },
    body: "# Plan\n\nThink first.\n\n- step one\n- step two",
    path: `/home/sam/.local/share/jarvis/skills/builtin/${String(p.name)}/SKILL.md`,
  }));
  c.handle("skills.create", (p) => ({ ok: true, path: `/home/sam/skills/${String(p.name)}/SKILL.md` }));
  c.handle("skills.pin", (p) => ({ ok: true, pinned: p.pinned }));
  c.handle("skills.unarchive", () => ({ ok: true }));
  c.handle("skills.remove", () => ({ ok: true }));
  c.handle("skills.invoke", (p) => ({ message: invokeMessage(String(p.name)) }));
  // commands
  c.handle("command.list", () => ({ commands: opts.commands ?? [] }));
  c.handle("command.create", () => ({ ok: true }));
  c.handle("command.remove", () => ({ ok: true }));
  return c;
}

function open(c = core(), path = "/team/forge", width = 1280) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  window.dispatchEvent(new Event("resize"));
  const link = new FakeLink(c, { outbox: memoryStore() });
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App link={link} history={history} />);
  return { c, link, history };
}

/** Params as sent, without the request id a non-repeatable call carries. */
const sent = (c: FakeCore, m: string) => c.seen(m).map((p) => Object.fromEntries(Object.entries(p).filter(([k]) => k !== "request_id")));

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/**
 * Types as a person does: click into the field, then every key lands wherever the focus is now
 * (fireEvent.change alone would hide a field that steals the focus back).
 */
function typeLikeAPerson(el: HTMLElement, text: string) {
  act(() => { el.focus(); });
  for (const ch of text) {
    const at = document.activeElement as HTMLInputElement | HTMLTextAreaElement;
    fireEvent.change(at, { target: { value: at.value + ch } });
  }
}

const library = async () => {
  const p = await screen.findByRole("region", { name: "Forge's panel" });
  fireEvent.click(within(p).getByRole("tab", { name: "Library" }));
  return within(p).getByRole("tabpanel");
};
const region = async (name: string) => within(await library()).findByRole("region", { name });

describe("Memory on the bot page", () => {
  it("lists the bot's memories, pinned ones marked, and never shows ids or kinds", async () => {
    open(core({ memories: [MEM("mem_a1", "Likes oat milk", { pinned: true }), MEM("mem_b2", "Works at night")] }));
    const mem = await region("Memory");
    const first = (await within(mem).findByRole("button", { name: /Likes oat milk/ })).closest("li") as HTMLElement;
    expect(within(first).getByText("On top")).toBeInTheDocument();
    expect(mem.textContent).not.toMatch(/mem_|semantic|fact/);
  });

  it("Add a memory saves it for this bot (memory.add with owner)", async () => {
    const { c } = open();
    const mem = await region("Memory");
    fireEvent.click(await within(mem).findByRole("button", { name: "Add a memory" }));
    fireEvent.change(within(mem).getByRole("textbox", { name: "What to remember" }), { target: { value: "Ships on Fridays" } });
    fireEvent.click(within(mem).getByRole("button", { name: "Remember" }));
    await waitFor(() => { expect(sent(c, "memory.add")).toEqual([{ text: "Ships on Fridays", owner: "forge" }]); });
    act(() => { c.emit("memory.changed", { id: "mem_1", op: "add" }); });
    expect(await within(mem).findByRole("button", { name: /Ships on Fridays/ })).toBeInTheDocument();
  });

  it("Core's refusals are said in the app's own words, never Core's message", async () => {
    const c = core();
    let code = "credential_refused";
    c.handle("memory.add", () => ({ error: { code, message: "refused at /home/sam/.local/share/jarvis/memory.db" } }));
    open(c);
    const mem = await region("Memory");
    fireEvent.click(await within(mem).findByRole("button", { name: "Add a memory" }));
    const box = within(mem).getByRole("textbox", { name: "What to remember" });
    fireEvent.change(box, { target: { value: "sk-abc" } });
    fireEvent.click(within(mem).getByRole("button", { name: "Remember" }));
    expect(await within(mem).findByText("That looks like a password or key. Keep it in the Vault instead.")).toBeInTheDocument();
    code = "memory_too_large";
    fireEvent.click(within(mem).getByRole("button", { name: "Remember" }));
    expect(await within(mem).findByText("That's too long to remember: 2,000 characters at most.")).toBeInTheDocument();
    code = "never_store";
    fireEvent.click(within(mem).getByRole("button", { name: "Remember" }));
    expect(await within(mem).findByText("You've told Cindro never to keep that.")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("/home/sam");
  });

  it("open a memory: Fix wording edits it in place (memory.edit)", async () => {
    const { c } = open(core({ memories: [MEM("m1", "Likes oat milk")] }));
    const mem = await region("Memory");
    fireEvent.click(await within(mem).findByRole("button", { name: /Likes oat milk/ }));
    fireEvent.click(within(mem).getByRole("button", { name: "Fix wording" }));
    const box = within(mem).getByRole("textbox", { name: "Memory" });
    expect(box).toHaveValue("Likes oat milk");
    fireEvent.change(box, { target: { value: "Likes oat milk in coffee" } });
    fireEvent.click(within(mem).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(c.seen("memory.edit")).toEqual([{ id: "m1", text: "Likes oat milk in coffee" }]); });
    act(() => { c.emit("memory.changed", { id: "m1", op: "edit" }); });
    expect(await within(mem).findByText("Likes oat milk in coffee")).toBeInTheDocument();
  });

  it("It's changed keeps the old one as an earlier version (memory.supersede)", async () => {
    const { c } = open(core({ memories: [MEM("m1", "Lives in Lisbon")] }));
    const mem = await region("Memory");
    fireEvent.click(await within(mem).findByRole("button", { name: /Lives in Lisbon/ }));
    fireEvent.click(within(mem).getByRole("button", { name: "It's changed" }));
    fireEvent.change(within(mem).getByRole("textbox", { name: "What's true now" }), { target: { value: "Lives in Porto" } });
    fireEvent.click(within(mem).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(sent(c, "memory.supersede")).toEqual([{ id: "m1", text: "Lives in Porto" }]); });
  });

  it("Earlier versions lists what it said before, with when and who", async () => {
    const { c } = open(core({ memories: [MEM("m1", "Likes oat milk")] }));
    const mem = await region("Memory");
    fireEvent.click(await within(mem).findByRole("button", { name: /Likes oat milk/ }));
    fireEvent.click(within(mem).getByRole("button", { name: "Earlier versions" }));
    const list = await within(mem).findByRole("list", { name: "Earlier versions" });
    expect(within(list).getByText("Likes milk")).toBeInTheDocument();
    expect(list.textContent).toMatch(/You/);
    expect(c.seen("memory.revisions")).toEqual([{ id: "m1" }]);
  });

  it("Keep it on top is a switch that pins at once (no event comes from Core)", async () => {
    const c = core({ memories: [MEM("m1", "Likes oat milk")] });
    open(c);
    const mem = await region("Memory");
    fireEvent.click(await within(mem).findByRole("button", { name: /Likes oat milk/ }));
    const pin = within(mem).getByRole("switch", { name: "Keep it on top" });
    expect(pin).toHaveAttribute("aria-checked", "false");
    fireEvent.click(pin);
    expect(within(mem).getByRole("switch", { name: "Keep it on top" })).toHaveAttribute("aria-checked", "true");
    await waitFor(() => { expect(c.seen("memory.pin")).toEqual([{ id: "m1", pinned: true }]); });
    expect(await within(mem).findByText("On top")).toBeInTheDocument();
  });

  it("two quick refused changes end as Core has it, and say so", async () => {
    const c = core({ memories: [MEM("m1", "Likes oat milk")] });
    c.handle("memory.pin", () => c.defer());
    open(c);
    const mem = await region("Memory");
    fireEvent.click(await within(mem).findByRole("button", { name: /Likes oat milk/ }));
    fireEvent.click(within(mem).getByRole("switch", { name: "Keep it on top" }));
    fireEvent.click(within(mem).getByRole("switch", { name: "Keep it on top" }));
    await waitFor(() => { expect(c.seen("memory.pin")).toHaveLength(2); });
    const refused = { error: { code: "not_found", message: "memory not found (or superseded)" } };
    act(() => { c.settle("memory.pin", refused); });
    act(() => { c.settle("memory.pin", refused); });
    expect((await screen.findAllByText("Couldn't change that. It's back as it was."))[0]).toBeInTheDocument();
    await waitFor(() => { expect(within(mem).getByRole("switch", { name: "Keep it on top" })).toHaveAttribute("aria-checked", "false"); });
  });

  it("It's changed sends once, however fast you press Save", async () => {
    const c = core({ memories: [MEM("m1", "Lives in Lisbon")] });
    c.handle("memory.supersede", () => c.defer());
    open(c);
    const mem = await region("Memory");
    fireEvent.click(await within(mem).findByRole("button", { name: /Lives in Lisbon/ }));
    fireEvent.click(within(mem).getByRole("button", { name: "It's changed" }));
    fireEvent.change(within(mem).getByRole("textbox", { name: "What's true now" }), { target: { value: "Lives in Porto" } });
    fireEvent.click(within(mem).getByRole("button", { name: "Save" }));
    fireEvent.click(within(mem).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(c.seen("memory.supersede")).toHaveLength(1); });
    await new Promise((r) => setTimeout(r, 50));
    expect(c.seen("memory.supersede")).toHaveLength(1);
  });

  it("the Library search waits for a pause in typing before asking Core", async () => {
    const c = core({ memories: [MEM("m1", "Likes oat milk")] });
    open(c);
    const lib = await library();
    const box = within(lib).getByRole("searchbox", { name: "Search Forge's library" });
    fireEvent.change(box, { target: { value: "oa" } });
    fireEvent.change(box, { target: { value: "oat" } });
    await waitFor(() => { expect(c.seen("memory.search").length).toBeGreaterThan(0); });
    expect(c.seen("memory.search").map((p) => p.q)).toEqual(["oat"]);
  });

  it("Share with every bot is a switch (memory.share)", async () => {
    const { c } = open(core({ memories: [MEM("m1", "Likes oat milk", { shared: true })] }));
    const mem = await region("Memory");
    fireEvent.click(await within(mem).findByRole("button", { name: /Likes oat milk/ }));
    const sw = within(mem).getByRole("switch", { name: "Share with every bot" });
    expect(sw).toHaveAttribute("aria-checked", "true");
    fireEvent.click(sw);
    await waitFor(() => { expect(c.seen("memory.share")).toEqual([{ id: "m1", shared: false }]); });
    expect(within(mem).getByRole("switch", { name: "Share with every bot" })).toHaveAttribute("aria-checked", "false");
  });

  it("Forget for good says exactly what goes, then removes it", async () => {
    const { c } = open(core({ memories: [MEM("m1", "Likes oat milk")] }));
    const mem = await region("Memory");
    fireEvent.click(await within(mem).findByRole("button", { name: /Likes oat milk/ }));
    fireEvent.click(within(mem).getByRole("button", { name: "Forget for good" }));
    expect(within(mem).getByText("This will: forget “Likes oat milk” for good, with its earlier versions and anything learned from it.")).toBeInTheDocument();
    expect(c.seen("memory.remove")).toHaveLength(0);
    fireEvent.click(within(mem).getByRole("button", { name: "Forget" }));
    await waitFor(() => { expect(c.seen("memory.remove")).toEqual([{ id: "m1" }]); });
    act(() => { c.emit("memory.changed", { id: "m1", op: "remove" }); });
    await waitFor(() => { expect(within(mem).queryByText("Likes oat milk")).toBeNull(); });
  });

  it("a shorter Forget after (which deletes with no event from Core) reads the memory lists again", async () => {
    const c = core({ memories: [MEM("m1", "Likes oat milk")] });
    c.handle("memory.settings.get", () => ({ retention_days: 90, never_store: [] }));
    c.handle("memory.settings.set", () => ({ retention_days: 30, never_store: [], worker_workspaces: {} }));
    c.handle("memory.life", () => ({ life: {} }));
    const { history } = open(c);
    const mem = await region("Memory");
    await within(mem).findByRole("button", { name: /Likes oat milk/ });
    const lists = c.seen("memory.list").length;
    act(() => { history.push("/team/forge?sheet=you"); });
    const d = await screen.findByRole("dialog", { name: "Cindro" });
    const sec = await within(d).findByRole("region", { name: "What Cindro knows about you" });
    const group = await within(sec).findByRole("radiogroup", { name: "Forget what bots learned after" });
    await waitFor(() => { expect(within(group).getByRole("radio", { name: "90 days" })).toBeChecked(); });
    fireEvent.click(within(group).getByRole("radio", { name: "30 days" }));
    fireEvent.click(within(sec).getByRole("button", { name: "Forget after 30 days" }));
    await waitFor(() => { expect(c.seen("memory.settings.set")).toHaveLength(1); });
    act(() => { history.push("/team/forge"); });
    await region("Memory");
    await waitFor(() => { expect(c.seen("memory.list").length).toBeGreaterThan(lists); });
  });

  it("Cindro's own page also lists what bots learned for everyone (Core keeps it with no owner)", async () => {
    const c = core();
    c.handle("memory.list", (p) => ({
      memories: p.owner === "user" ? [MEM("g1", "The CI runs on Fridays", { owner: "", domain: "work", provenance: "model" })] : [MEM("e1", "Sam likes short answers", { owner: "exec" })],
    }));
    open(c, "/team/exec");
    const p = await screen.findByRole("region", { name: "Cindro's panel" });
    fireEvent.click(within(p).getByRole("tab", { name: "Library" }));
    const mem = await within(within(p).getByRole("tabpanel")).findByRole("region", { name: "Memory" });
    expect(await within(mem).findByText("The CI runs on Fridays")).toBeInTheDocument();
    expect(within(mem).getByText("Sam likes short answers")).toBeInTheDocument();
    expect(sent(c, "memory.list")).toEqual(expect.arrayContaining([{ owner: "exec", limit: 200 }, { owner: "user", limit: 200 }]));
  });

  it("a memory found only by search shows Core's own share and date, not made-up ones", async () => {
    const c = core({ memories: [] });
    c.handle("memory.search", () => ({ memories: [MEM("m9", "Oat milk, kept private", { shared: false, updated: Date.now() - 3 * 3_600_000 })] }));
    open(c);
    const lib = await library();
    fireEvent.change(within(lib).getByRole("searchbox", { name: "Search Forge's library" }), { target: { value: "oat" } });
    // Memory steps aside until something matches (P08 review m1).
    const mem = await within(lib).findByRole("region", { name: "Memory" }, { timeout: 3000 });
    fireEvent.click(await within(mem).findByRole("button", { name: /Oat milk, kept private/ }, { timeout: 3000 }));
    expect(within(mem).getByRole("switch", { name: "Share with every bot" })).toHaveAttribute("aria-checked", "false");
    expect(within(mem).getByText(/Saved 3 h/)).toBeInTheDocument();
  });

  it("the Library search also asks Core, and shows this bot's matches beyond the list", async () => {
    const c = core({ memories: [MEM("m1", "Likes oat milk")] });
    c.handle("memory.search", () => ({ memories: [MEM("m9", "Oat milk from the corner shop"), MEM("x1", "Oat bars", { owner: "exec" })] }));
    open(c);
    const lib = await library();
    fireEvent.change(within(lib).getByRole("searchbox", { name: "Search Forge's library" }), { target: { value: "oat" } });
    // Memory steps aside until something matches (P08 review m1).
    const mem = await within(lib).findByRole("region", { name: "Memory" }, { timeout: 3000 });
    expect(await within(mem).findByText("Oat milk from the corner shop")).toBeInTheDocument();
    expect(within(mem).getByText("Likes oat milk")).toBeInTheDocument();
    expect(within(mem).queryByText("Oat bars")).toBeNull();
    expect(c.seen("memory.search").at(-1)).toEqual({ q: "oat", limit: 50 });
  });
});

describe("Skills on the bot page", () => {
  it("lists every skill with how often it's used, says they're shared, never shows a path", async () => {
    open(core({ skills: [SKILL("planning", { description: "Plans a project", use_count: 4, pinned: true })] }));
    const skills = await region("Skills");
    expect(await within(skills).findByText("Every bot can use these.")).toBeInTheDocument();
    const row = within(skills).getByRole("button", { name: /planning/ }).closest("li") as HTMLElement;
    expect(row).toHaveTextContent("Used 4 times");
    expect(document.body.textContent).not.toContain("/home/sam");
  });

  it("a skill row says how often it's used and that it's kept on its own sub line, not in a squeezed column (P08 review M9)", async () => {
    open(core({ skills: [SKILL("planning", { description: "Plans a project", use_count: 4, pinned: true })] }));
    const skills = await region("Skills");
    const row = await within(skills).findByRole("button", { name: /planning/ });
    expect(row).toHaveTextContent("Used 4 times · Kept");
    expect(row.closest("li")?.querySelectorAll(":scope > div > *")).toHaveLength(1);
  });

  it("open shows the skill as a page (headings and lists), never as raw Markdown", async () => {
    const { c } = open(core({ skills: [SKILL("planning")] }));
    const skills = await region("Skills");
    fireEvent.click(await within(skills).findByRole("button", { name: /planning/ }));
    const page = await within(skills).findByRole("article", { name: "planning" });
    expect(within(page).getByRole("heading", { name: "Plan" })).toBeInTheDocument();
    expect(within(page).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["step one", "step two"]);
    expect(page.textContent).not.toContain("# Plan");
    expect(c.seen("skills.get")).toEqual([{ name: "planning" }]);
  });

  it("a long skill page folds with Show all, not a box that scrolls inside the panel (P08 review M4)", async () => {
    const c = core({ skills: [SKILL("planning")] });
    const long = ["# Plan", "", ...Array.from({ length: 30 }, (_, i) => `- step ${String(i + 1)}`)].join("\n");
    c.handle("skills.get", () => ({ frontmatter: { name: "planning", description: "", tags: [], group: "self", self_authored: true }, body: long }));
    open(c);
    const skills = await region("Skills");
    fireEvent.click(await within(skills).findByRole("button", { name: /planning/ }));
    const page = await within(skills).findByRole("article", { name: "planning" });
    expect(page).toHaveAttribute("data-folded", "true");
    fireEvent.click(within(skills).getByRole("button", { name: "Show all" }));
    expect(page).toHaveAttribute("data-folded", "false");
    expect(within(skills).queryByRole("button", { name: "Show all" })).toBeNull();
  });

  it("Edit shows the changes, then saves with its group, description and tags; Undo saves the old skill back", async () => {
    const { c } = open(core({ skills: [SKILL("planning", { group: "builtin" })] }));
    const skills = await region("Skills");
    fireEvent.click(await within(skills).findByRole("button", { name: /planning/ }));
    await within(skills).findByRole("article", { name: "planning" });
    fireEvent.click(within(skills).getByRole("button", { name: "Edit" }));
    const box = within(skills).getByRole("textbox", { name: "Skill" });
    fireEvent.change(box, { target: { value: "# Plan\n\nThink first.\n\n- step one\n- step three" } });
    fireEvent.change(within(skills).getByRole("textbox", { name: "What it does" }), { target: { value: "Plans a project in three steps" } });
    fireEvent.click(within(skills).getByRole("button", { name: "See changes" }));
    const changes = within(skills).getByRole("list", { name: "Changes" });
    expect(within(changes).getByText("- step two").closest("li")).toHaveAttribute("data-change", "del");
    expect(within(changes).getByText("- step three").closest("li")).toHaveAttribute("data-change", "add");
    // The unchanged top folds away, so the change shows without scrolling (P08 review M13).
    expect(within(changes).getByText("… 4 lines the same")).toBeInTheDocument();
    expect(within(changes).queryByText("Think first.")).toBeNull();
    fireEvent.click(within(skills).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(c.seen("skills.create")).toEqual([{ name: "planning", group: "builtin", description: "Plans a project in three steps", tags: ["work"], body: "# Plan\n\nThink first.\n\n- step one\n- step three" }]);
    });
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    // Undo puts the whole skill back: its words and what it does.
    await waitFor(() => {
      expect(c.seen("skills.create").at(-1)).toEqual({ name: "planning", group: "builtin", description: "Plans a project", tags: ["work"], body: "# Plan\n\nThink first.\n\n- step one\n- step two" });
    });
  });

  it("Keep pins a skill so Cindro never tidies it away (skills.pin)", async () => {
    const { c } = open(core({ skills: [SKILL("planning")] }));
    const skills = await region("Skills");
    fireEvent.click(await within(skills).findByRole("button", { name: /planning/ }));
    fireEvent.click(await within(skills).findByRole("switch", { name: "Keep" }));
    await waitFor(() => { expect(c.seen("skills.pin")).toEqual([{ name: "planning", pinned: true }]); });
  });

  it("Use now runs it in this bot's chat, which shows it as the skill used, never its folder", async () => {
    const { c } = open(core({ skills: [SKILL("planning")] }));
    c.handle("session.send", () => c.defer());
    const skills = await region("Skills");
    fireEvent.click(await within(skills).findByRole("button", { name: /planning/ }));
    fireEvent.click(await within(skills).findByRole("button", { name: "Use now" }));
    await waitFor(() => { expect(c.seen("skills.invoke")).toEqual([{ name: "planning" }]); });
    await waitFor(() => { expect(c.seen("session.send").at(-1)).toMatchObject({ session_id: "s_forge", text: invokeMessage("planning") }); });
    const log = await screen.findByRole("log", { name: /Forge/ });
    expect(await within(log).findByText("Used the skill planning")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("/home/");
    expect(document.body.textContent).not.toContain("SKILL INVOKED");
    act(() => { c.settle("session.send", { ok: true }); });
    act(() => { c.emit("session.event", { session_id: "s_forge", seq: 900, ts: 900_000, ev: { kind: "message", role: "user", text: invokeMessage("planning", "the launch") } }); });
    expect(await within(log).findByText("Used the skill planning: the launch")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("/home/");
  });

  it("a skill that can't be read says so, with Try again", async () => {
    const c = core({ skills: [SKILL("planning")] });
    c.handle("skills.get", () => ({ error: { code: "no_skill", message: "no skill at /home/sam/x" } }));
    open(c);
    const skills = await region("Skills");
    fireEvent.click(await within(skills).findByRole("button", { name: /planning/ }));
    expect(await within(skills).findByText("That skill isn't there any more.")).toBeInTheDocument();
    c.handle("skills.get", () => ({ frontmatter: { name: "planning", description: "", tags: [], group: "self", self_authored: true }, body: "# Plan" }));
    fireEvent.click(within(skills).getByRole("button", { name: "Try again" }));
    expect(await within(skills).findByRole("article", { name: "planning" })).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("/home/sam");
  });

  it("Edit warns when a save can't keep the skill as it is (settings Cindro can't edit, or a skill kept elsewhere)", async () => {
    const c = core({ skills: [SKILL("review", { path: "/home/sam/.claude/skills/review/SKILL.md", self_authored: false })] });
    c.handle("skills.get", () => ({
      frontmatter: { name: "review", description: "Reviews code", tags: [], group: "self", self_authored: false, "allowed-tools": "Bash" },
      body: "# Review",
      path: "/home/sam/.claude/skills/review/SKILL.md",
    }));
    open(c);
    const skills = await region("Skills");
    fireEvent.click(await within(skills).findByRole("button", { name: /review/ }));
    await within(skills).findByRole("article", { name: "review" });
    // Core can't pin a skill kept with another app's skills.
    expect(within(skills).queryByRole("switch", { name: "Keep" })).toBeNull();
    fireEvent.click(within(skills).getByRole("button", { name: "Edit" }));
    expect(within(skills).getByText("Saving here drops some of its settings that Cindro can't edit.")).toBeInTheDocument();
    expect(within(skills).getByText("This skill is kept outside Cindro's own skills. Saving makes Cindro's own copy; the original stays as it is.")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(".claude");
  });

  it("Delete confirms, then removes it for good", async () => {
    const { c } = open(core({ skills: [SKILL("planning")] }));
    const skills = await region("Skills");
    fireEvent.click(await within(skills).findByRole("button", { name: /planning/ }));
    fireEvent.click(await within(skills).findByRole("button", { name: "Delete" }));
    expect(within(skills).getByText("This will: delete the skill planning for good.")).toBeInTheDocument();
    fireEvent.click(within(skills).getByRole("button", { name: "Delete for good" }));
    await waitFor(() => { expect(c.seen("skills.remove")).toEqual([{ name: "planning" }]); });
  });

  it("New skill makes one in your own group; a taken name is refused before Core overwrites it", async () => {
    const { c } = open(core({ skills: [SKILL("planning")] }));
    const skills = await region("Skills");
    fireEvent.click(await within(skills).findByRole("button", { name: "New skill" }));
    fireEvent.change(within(skills).getByRole("textbox", { name: "Name" }), { target: { value: "planning" } });
    fireEvent.change(within(skills).getByRole("textbox", { name: "What it does" }), { target: { value: "Plans" } });
    fireEvent.change(within(skills).getByRole("textbox", { name: "Skill" }), { target: { value: "Do it." } });
    fireEvent.click(within(skills).getByRole("button", { name: "Create" }));
    expect(await within(skills).findByText("There's already a skill called planning.")).toBeInTheDocument();
    expect(c.seen("skills.create")).toHaveLength(0);
    fireEvent.change(within(skills).getByRole("textbox", { name: "Name" }), { target: { value: "standup" } });
    fireEvent.click(within(skills).getByRole("button", { name: "Create" }));
    await waitFor(() => { expect(c.seen("skills.create")).toEqual([{ name: "standup", group: "self", description: "Plans", tags: [], body: "Do it." }]); });
  });

  it("a taken name is found the way Core names folders, among active and tidied-away skills", async () => {
    const { c } = open(core({ skills: [SKILL("Weekly Report")], archived: [SKILL("Old Report")] }));
    const skills = await region("Skills");
    fireEvent.click(await within(skills).findByRole("button", { name: "New skill" }));
    const name = within(skills).getByRole("textbox", { name: "Name" });
    fireEvent.change(name, { target: { value: "weekly report!" } });
    fireEvent.change(within(skills).getByRole("textbox", { name: "Skill" }), { target: { value: "Do it." } });
    fireEvent.click(within(skills).getByRole("button", { name: "Create" }));
    expect(await within(skills).findByText("There's already a skill called Weekly Report.")).toBeInTheDocument();
    fireEvent.change(name, { target: { value: "old-report" } });
    fireEvent.click(within(skills).getByRole("button", { name: "Create" }));
    expect(await within(skills).findByText("There's already a skill called Old Report.")).toBeInTheDocument();
    expect(c.seen("skills.create")).toHaveLength(0);
  });

  it("Tidied away shows only when something was tidied away (P08 review m3)", async () => {
    const { c } = open(core({ skills: [SKILL("planning")], archived: [] }));
    const skills = await region("Skills");
    await within(skills).findByRole("button", { name: /planning/ });
    await waitFor(() => { expect(c.seen("skills.list_archived")).toHaveLength(1); });
    expect(within(skills).queryByRole("button", { name: "Tidied away" })).toBeNull();
  });

  it("Tidied away lists archived skills, and Bring back restores one", async () => {
    const { c } = open(core({ skills: [SKILL("planning")], archived: [SKILL("old-report")] }));
    const skills = await region("Skills");
    fireEvent.click(await within(skills).findByRole("button", { name: "Tidied away" }));
    fireEvent.click(await within(skills).findByRole("button", { name: "Bring back old-report" }));
    await waitFor(() => { expect(c.seen("skills.unarchive")).toEqual([{ name: "old-report" }]); });
  });
});

describe("Undo after a change that can be taken back (BRIEF §4)", () => {
  it("Add a memory: Undo forgets the one just added", async () => {
    const { c } = open();
    const mem = await region("Memory");
    fireEvent.click(await within(mem).findByRole("button", { name: "Add a memory" }));
    fireEvent.change(within(mem).getByRole("textbox", { name: "What to remember" }), { target: { value: "Ships on Fridays" } });
    fireEvent.click(within(mem).getByRole("button", { name: "Remember" }));
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => { expect(c.seen("memory.remove")).toEqual([{ id: "mem_1" }]); });
  });

  it("Fix wording: Undo puts the old words back", async () => {
    const { c } = open(core({ memories: [MEM("m1", "Likes oat milk")] }));
    const mem = await region("Memory");
    fireEvent.click(await within(mem).findByRole("button", { name: /Likes oat milk/ }));
    fireEvent.click(within(mem).getByRole("button", { name: "Fix wording" }));
    fireEvent.change(within(mem).getByRole("textbox", { name: "Memory" }), { target: { value: "Likes oat milk in coffee" } });
    fireEvent.click(within(mem).getByRole("button", { name: "Save" }));
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => { expect(c.seen("memory.edit")).toEqual([{ id: "m1", text: "Likes oat milk in coffee" }, { id: "m1", text: "Likes oat milk" }]); });
  });

  it("New skill: Undo deletes the skill just made", async () => {
    const { c } = open(core({ skills: [SKILL("planning")] }));
    const skills = await region("Skills");
    fireEvent.click(await within(skills).findByRole("button", { name: "New skill" }));
    fireEvent.change(within(skills).getByRole("textbox", { name: "Name" }), { target: { value: "standup" } });
    fireEvent.change(within(skills).getByRole("textbox", { name: "Skill" }), { target: { value: "Do it." } });
    fireEvent.click(within(skills).getByRole("button", { name: "Create" }));
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => { expect(c.seen("skills.remove")).toEqual([{ name: "standup" }]); });
  });

  it("Add a / command: Undo removes it", async () => {
    const { c } = open();
    const cmds = await region("/ commands");
    fireEvent.click(await within(cmds).findByRole("button", { name: "Add a / command" }));
    fireEvent.change(within(cmds).getByRole("textbox", { name: "Name" }), { target: { value: "standup" } });
    fireEvent.change(within(cmds).getByRole("textbox", { name: "What to send" }), { target: { value: "Write my standup" } });
    fireEvent.click(within(cmds).getByRole("button", { name: "Create" }));
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => { expect(c.seen("command.remove")).toEqual([{ name: "standup" }]); });
  });
});

describe("typing in the Library's forms", () => {
  it("New skill: each field keeps the focus while you type (the cursor never jumps back to Name)", async () => {
    open(core({ skills: [SKILL("planning")] }));
    const skills = await region("Skills");
    fireEvent.click(await within(skills).findByRole("button", { name: "New skill" }));
    const name = within(skills).getByRole("textbox", { name: "Name" });
    expect(name).toHaveFocus();
    typeLikeAPerson(name, "standup");
    typeLikeAPerson(within(skills).getByRole("textbox", { name: "What it does" }), "Writes my standup");
    typeLikeAPerson(within(skills).getByRole("textbox", { name: "Skill" }), "Do it.");
    expect(name).toHaveValue("standup");
    expect(within(skills).getByRole("textbox", { name: "What it does" })).toHaveValue("Writes my standup");
    expect(within(skills).getByRole("textbox", { name: "Skill" })).toHaveValue("Do it.");
  });

  it("Add a / command: the same", async () => {
    open(core());
    const cmds = await region("/ commands");
    fireEvent.click(await within(cmds).findByRole("button", { name: "Add a / command" }));
    typeLikeAPerson(within(cmds).getByRole("textbox", { name: "Name" }), "ship");
    typeLikeAPerson(within(cmds).getByRole("textbox", { name: "What it does" }), "Ship it");
    expect(within(cmds).getByRole("textbox", { name: "Name" })).toHaveValue("ship");
    expect(within(cmds).getByRole("textbox", { name: "What it does" })).toHaveValue("Ship it");
  });

  it("a card opened while searching stays open when the search stops matching and is cleared", async () => {
    open(core({ memories: [MEM("m1", "Likes oat milk")] }));
    const lib = await library();
    const search = within(lib).getByRole("searchbox", { name: "Search Forge's library" });
    fireEvent.change(search, { target: { value: "oat" } });
    const mem = await within(lib).findByRole("region", { name: "Memory" });
    fireEvent.click(await within(mem).findByRole("button", { name: /Likes oat milk/ }));
    fireEvent.change(search, { target: { value: "zzz" } });
    await within(lib).findByText("Nothing in Forge's library matches “zzz”");
    fireEvent.change(search, { target: { value: "" } });
    const again = await within(lib).findByRole("region", { name: "Memory" });
    expect(within(again).getByRole("button", { name: "Fix wording" })).toBeInTheDocument();
  });

  it("the Library search keeps the focus while a form is open below it", async () => {
    open(core({ memories: [MEM("m1", "Likes oat milk")] }));
    const lib = await library();
    const mem = within(lib).getByRole("region", { name: "Memory" });
    fireEvent.click(await within(mem).findByRole("button", { name: "Add a memory" }));
    const cmds = within(lib).getByRole("region", { name: "/ commands" });
    fireEvent.click(await within(cmds).findByRole("button", { name: "Add a / command" }));
    const search = within(lib).getByRole("searchbox", { name: "Search Forge's library" });
    typeLikeAPerson(search, "oat");
    expect(search).toHaveValue("oat");
  });
});

describe("/ commands on the bot page", () => {
  it("lists them by name and words, never their target", async () => {
    open(core({ commands: [{ name: "standup", description: "Write my standup", action_kind: "shell", action_target: "scripts/standup.sh", self_authored: true }] }));
    const cmds = await region("/ commands");
    expect(await within(cmds).findByText("/standup")).toBeInTheDocument();
    expect(within(cmds).getByText("Write my standup")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("standup.sh");
  });

  it("Add a / command makes a prompt command; a taken name is said plainly", async () => {
    const c = core();
    c.handle("command.create", () => ({ error: { code: "invalid_command", message: "command already exists: /home/sam/x" } }));
    open(c);
    const cmds = await region("/ commands");
    fireEvent.click(await within(cmds).findByRole("button", { name: "Add a / command" }));
    fireEvent.change(within(cmds).getByRole("textbox", { name: "Name" }), { target: { value: "standup" } });
    fireEvent.change(within(cmds).getByRole("textbox", { name: "What it does" }), { target: { value: "Write my standup" } });
    fireEvent.change(within(cmds).getByRole("textbox", { name: "What to send" }), { target: { value: "Write my standup from {{ARGS}}" } });
    fireEvent.click(within(cmds).getByRole("button", { name: "Create" }));
    await waitFor(() => {
      expect(sent(c, "command.create")).toEqual([{ name: "standup", description: "Write my standup", action_kind: "prompt", body: "Write my standup from {{ARGS}}" }]);
    });
    expect(await within(cmds).findByText("That name is taken, or kept for Cindro's own commands.")).toBeInTheDocument();
  });

  it("Remove confirms (its words can't be read back), then removes it", async () => {
    const { c } = open(core({ commands: [{ name: "standup", description: "Write my standup", action_kind: "prompt", action_target: "", self_authored: true }] }));
    const cmds = await region("/ commands");
    fireEvent.click(await within(cmds).findByRole("button", { name: "Remove /standup" }));
    expect(within(cmds).getByText("This will: remove /standup. Its words can't be brought back.")).toBeInTheDocument();
    fireEvent.click(within(cmds).getByRole("button", { name: "Remove" }));
    await waitFor(() => { expect(c.seen("command.remove")).toEqual([{ name: "standup" }]); });
  });
});

describe("the chat's Memory chip (Detailed)", () => {
  it("Simple has no chip", async () => {
    open(core());
    await screen.findByRole("log", { name: /Forge/ });
    expect(screen.queryByRole("button", { name: /^Memory/ })).toBeNull();
  });

  it("Detailed shows what this turn used, how full the chat is, squeezes and what happened", async () => {
    const c = core({ detail: "detailed" });
    c.handle("memory.usage", () => ({
      session_id: "s_forge",
      usage: [
        // Core's shape: a string epoch, newest row first (ORDER BY id DESC). The older epoch sorts
        // after the newer one as text, and its turn is higher: neither may decide what's newest.
        { turn: 3, epoch: "api:2:9f3c", id: "m1", layer: "semantic", reason: "match", tokens: 10, ts: 3, text: "Likes oat milk" },
        { turn: 3, epoch: "api:2:9f3c", id: "goal", layer: "working", reason: "goal", tokens: 4, ts: 3, text: "the session goal" },
        { turn: 3, epoch: "api:2:9f3c", id: "skill:planning", layer: "procedural", reason: "skill", tokens: 9, ts: 3 },
        { turn: 2, epoch: "api:2:9f3c", id: "m2", layer: "semantic", reason: "recent", tokens: 10, ts: 2, text: "Works at night" },
        { turn: 7, epoch: "claude:0", id: "m3", layer: "semantic", reason: "recent", tokens: 10, ts: 1, text: "Old epoch" },
      ],
    }));
    c.handle("context.budget", () => ({ session_id: "s_forge", window: 200_000, percent: 42, used_tokens: 84_000, memory_tokens: 2_000, compactions: 1 }));
    c.handle("memory.compactions", () => ({ compactions: [{ id: "c1", ts: 1_700_000_000_000, before_tokens: 150_000, after_tokens: 40_000, dropped: 30, kept: {}, summary: "Talked about builds" }] }));
    c.handle("memory.timeline", () => ({ episodes: [{ id: 1, session_id: "s_forge", bot: "forge", kind: "turn", title: "Fixed the CI build", summary: "…", evidence: [{ type: "session", ref: "s_forge" }], domain: "", project: "", ts: 1_700_000_000_000 }] }));
    open(c);
    const chip = await screen.findByRole("button", { name: "Memory: 1 used" });
    fireEvent.click(chip);
    const box = await screen.findByRole("dialog", { name: "Memory in this chat" });
    const used = within(box).getByRole("list", { name: "Used this turn" });
    expect(within(used).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Likes oat milk"]);
    // It says what is full (P08 review m9).
    expect(await within(box).findByText("This chat is 42% full")).toBeInTheDocument();
    expect(within(box).getByRole("list", { name: "Squeezed earlier" })).toHaveTextContent("Talked about builds");
    expect(within(box).getByRole("list", { name: "From this chat" })).toHaveTextContent("Fixed the CI build");
    expect(box.textContent).not.toMatch(/s_forge|skill:|mem_/);
    expect(c.seen("memory.usage").at(-1)).toEqual({ session: "s_forge" });
  });

  it("only what the chip shows on its face is read every turn; the rest when it opens", async () => {
    const c = core({ detail: "detailed" });
    open(c);
    const chip = await screen.findByRole("button", { name: /^Memory/ });
    await waitFor(() => { expect(c.seen("memory.usage").length).toBeGreaterThan(0); });
    act(() => { c.emit("context.meter", { session_id: "s_forge", percent: 10, turn: 4 }); });
    await waitFor(() => { expect(c.seen("memory.usage").length).toBeGreaterThan(1); });
    expect(c.seen("memory.timeline")).toHaveLength(0);
    expect(c.seen("memory.compactions")).toHaveLength(0);
    fireEvent.click(chip);
    await waitFor(() => { expect(c.seen("memory.timeline")).toHaveLength(1); });
    expect(c.seen("memory.compactions")).toHaveLength(1);
  });

  it("the popover takes the focus, Esc closes it and the focus goes back to the chip (P08 review M10)", async () => {
    open(core({ detail: "detailed" }));
    const chip = await screen.findByRole("button", { name: /^Memory/ });
    fireEvent.click(chip);
    const box = await screen.findByRole("dialog", { name: "Memory in this chat" });
    await waitFor(() => { expect(box.contains(document.activeElement)).toBe(true); });
    fireEvent.keyDown(document.activeElement ?? box, { key: "Escape" });
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Memory in this chat" })).toBeNull(); });
    expect(chip).toHaveFocus();
  });

  it("a press outside the popover closes it", async () => {
    open(core({ detail: "detailed" }));
    fireEvent.click(await screen.findByRole("button", { name: /^Memory/ }));
    await screen.findByRole("dialog", { name: "Memory in this chat" });
    fireEvent.pointerDown(screen.getByRole("log", { name: /Forge/ }));
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Memory in this chat" })).toBeNull(); });
  });

  it("an empty chat's chip just says Memory, and an empty meter isn't drawn (P08 review m11)", async () => {
    const c = core({ detail: "detailed" });
    c.handle("context.budget", () => ({ session_id: "s_forge", window: 200_000, percent: 0, used_tokens: 0, memory_tokens: 0, compactions: 0 }));
    open(c);
    const chip = await screen.findByRole("button", { name: "Memory" });
    fireEvent.click(chip);
    const box = await screen.findByRole("dialog", { name: "Memory in this chat" });
    await within(box).findByText("Nothing kept from this chat yet.");
    expect(within(box).queryByText(/% full/)).toBeNull();
  });

  it("on a phone the chip is a mark and a count, and opens as a sheet from the bottom (P08 review B2)", async () => {
    const c = core({ detail: "detailed" });
    c.handle("memory.usage", () => ({ session_id: "s_forge", usage: [{ turn: 1, epoch: "api:1", id: "m1", layer: "semantic", reason: "match", tokens: 10, ts: 1, text: "Likes oat milk" }] }));
    open(c, "/team/forge", 390);
    const chip = await screen.findByRole("button", { name: "Memory: 1 used" });
    expect(chip).toHaveTextContent(/^1$/);
    fireEvent.click(chip);
    const box = await screen.findByRole("dialog", { name: "Memory in this chat" });
    expect(box).toHaveAttribute("aria-modal", "true");
  });

  it("context.meter reads what was used again", async () => {
    const c = core({ detail: "detailed" });
    open(c);
    await screen.findByRole("button", { name: /^Memory/ });
    const before = c.seen("memory.usage").length;
    act(() => { c.emit("context.meter", { session_id: "s_forge", percent: 10, turn: 4 }); });
    await waitFor(() => { expect(c.seen("memory.usage").length).toBeGreaterThan(before); });
  });
});
