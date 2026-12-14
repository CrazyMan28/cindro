/**
 * S08 the bot panel through the real app and a FakeCore shaped like a live jarvisd (PLAN S08
 * build notes): on a bot's page the side slot is its panel (head, Activity, Tasks, Library);
 * on compact the header face opens it as a sheet.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../app";
import type { LinkRole } from "../../protocol/link/CoreLink";
import { FakeCore, FakeLink } from "../../protocol/link/FakeLink";
import { memoryStore } from "../../protocol/outbox";

type Obj = Record<string, unknown>;

const BOTS: Obj[] = [
  { id: "exec", name: "Cindro", kind: "executive", standing_session_id: "s_exec", face: { body: "blob", colour: "#E8EAED", state: "idle" } },
  { id: "forge", name: "Forge", kind: "specialist", standing_session_id: "s_forge", identity: { personality: "Fixes builds" }, face: { body: "orb", colour: "#7FB3FF", state: "idle" } },
];

const HELLO = "hello world";
/** sha256("hello world") */
const HELLO_SHA = "b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9";

interface Opts {
  panel?: Obj;
  actions?: Obj[];
  tasks?: Obj[];
  holds?: Obj[];
  notes?: Obj[];
  memories?: Obj[];
  skills?: Obj[];
  files?: Obj[];
  jobs?: Obj[];
  pins?: string[];
}

function core(opts: Opts = {}) {
  const c = new FakeCore();
  let notes = opts.notes ?? [];
  c.handle("ping", () => ({ pong: true }));
  c.handle("session.subscribe", (p) => ({ subscribed: p.session_ids }));
  c.handle("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
  c.handle("bots.list", () => ({ bots: BOTS }));
  c.handle("bots.standing", (p) => ({ bot_id: p.id, session_id: p.id === "exec" ? "s_exec" : `s_${String(p.id)}` }));
  c.handle("bots.panel", (p) => ({
    bot: BOTS.find((b) => b.id === p.id) ?? { id: p.id },
    standing_session_id: `s_${String(p.id)}`,
    activity: { label: "Idle" },
    computer: { state: "none" },
    tasks: [],
    library: { files: [], root: "", memories: 0, skills: [] },
    voice_brain: { provider: "codex", model: "gpt-5.5", voice: "" },
    suggestions: [],
    ...opts.panel,
  }));
  c.handle("bots.suggestion.hide", () => ({ ok: true }));
  c.handle("jobs.list", () => ({ jobs: opts.jobs ?? [] }));
  c.handle("approval.pending", () => ({ approvals: [] }));
  c.handle("question.list", () => ({ questions: [] }));
  c.handle("phone.calls.list", () => ({ live: [] }));
  c.handle("agents.running", () => ({ agents: [] }));
  c.handle("ui.prefs.get", () => ({ boot: true, pins: opts.pins ?? [], rev: 1, detail: "simple" }));
  c.handle("ui.prefs.set", (p) => ({ ...p, rev: 2 }));
  c.handle("session.history", (p) => ({ events: [], session: { id: p.session_id, model: "big-model", brain: "api", state: "idle" }, last_seq: -1 }));
  c.handle("session.send", () => ({ ok: true }));
  c.handle("devices.overview", () => ({ devices: [] }));
  c.handle("mode.get_active", () => ({ mode: "normal" }));
  c.handle("schedule.list", () => ({ schedules: [] }));
  c.handle("checkin.list", () => ({ checkins: [] }));
  c.handle("onboarding.get", () => ({ done: true, objectives: {} }));
  c.handle("ui.manifest.get", () => ({ commands: [] }));
  c.handle("command.list", () => ({ commands: [] }));
  c.handle("skills.list", () => ({ skills: opts.skills ?? [] }));
  c.handle("plan.status", () => ({ active: false }));
  c.handle("recovery_pin.status", () => ({ set: false, locked_until: 0, usable: true, approval_phones: [] }));
  c.handle("action.list", () => ({ actions: opts.actions ?? [], metrics: {} }));
  c.handle("action.cancel", (p) => ({ action: { action_id: p.action_id, status: "canceled", can_cancel: false, error: "" } }));
  c.handle("task.list", () => ({ tasks: opts.tasks ?? [] }));
  c.handle("task.create", (p) => ({ id: "w_new", existed: false, task: { id: "w_new", title: p.title, prompt: p.prompt, status: "pending", owner_agent: p.owner_agent, session_id: "", spec: p.spec ?? {} } }));
  c.handle("task.cancel", (p) => ({ task: { id: p.id, status: "cancelled" } }));
  c.handle("ledger.list", () => ({ holds: opts.holds ?? [] }));
  c.handle("memory.list", () => ({ memories: opts.memories ?? [] }));
  c.handle("notes.list", () => ({ notes, size: 0, max: 16000, version: "v" }));
  c.handle("notes.put", (p) => {
    const id = typeof p.id === "string" ? p.id : `n${String(notes.length + 1)}`;
    notes = [...notes.filter((n) => n.id !== id), { id, title: p.title, body: p.body, updated: 1, updated_by: "user" }];
    return { id };
  });
  c.handle("notes.remove", (p) => {
    notes = notes.filter((n) => n.id !== p.id);
    return { removed: true };
  });
  c.handle("workspace.list", (p) => ({ roots: [{ id: `primary-${String(p.bot)}`, name: "Forge", owner: p.bot, owner_access: "read_write" }] }));
  c.handle("workspace.manifest", () => ({ root: "/w", files: opts.files ?? [{ path: "notes/hello.txt", size: 11, mtime: 1, sha256: HELLO_SHA }, { path: "top.md", size: 5, mtime: 2, sha256: "x" }], truncated: false, skipped: [] }));
  c.handle("workspace.read", () => ({ path: "notes/hello.txt", data_b64: btoa(HELLO), sha256: HELLO_SHA }));
  c.handle("workspace.write", (p) => ({ path: p.path, sha256: "new" }));
  return c;
}

class PhoneLink extends FakeLink {
  override get role(): LinkRole {
    return "phone";
  }
}

/** What the app sent, without the request_id every change carries (FEATURES X4). */
function sent(c: FakeCore, method: string): Obj[] {
  return c.seen(method).map((p: Obj) => Object.fromEntries(Object.entries(p).filter(([k]) => k !== "request_id")));
}

function setWidth(w: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: w });
  window.dispatchEvent(new Event("resize"));
}

function open(path = "/team/forge", c = core(), width = 1280, phone = false) {
  setWidth(width);
  const link = phone ? new PhoneLink(c, { outbox: memoryStore() }) : new FakeLink(c, { outbox: memoryStore() });
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App link={link} history={history} />);
  return { c, link, history };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  setWidth(1024);
});

const panel = () => screen.findByRole("region", { name: "Forge's panel" });
const tab = async (name: string) => {
  const p = await panel();
  fireEvent.click(within(p).getByRole("tab", { name }));
  return within(p).getByRole("tabpanel");
};

describe("the bot panel's place (S08)", () => {
  it("on a bot's page the side slot is that bot's panel, not the activity rail", async () => {
    open();
    const p = await panel();
    expect(p.closest("[data-region='side']")).not.toBeNull();
    expect(within(p).getByRole("heading", { name: "Forge" })).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "What each bot is doing" })).toBeNull();
  });

  it("on large the chat-list column lists the team to switch bots", async () => {
    const { history } = open("/team/forge", core(), 1600);
    const col = await screen.findByRole("navigation", { name: "Your team" });
    expect(col.closest("[data-region='chat-list']")).not.toBeNull();
    const current = within(col).getByRole("link", { name: /Forge/ });
    expect(current).toHaveAttribute("aria-current", "page");
    fireEvent.click(within(col).getByRole("link", { name: /Cindro/ }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
  });

  it("on compact the header face opens the panel as a sheet, and Back closes it", async () => {
    const { history } = open("/team/forge", core(), 390);
    await screen.findByRole("log", { name: /Forge/ });
    expect(screen.queryByRole("region", { name: "Forge's panel" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open Forge's panel" }));
    const sheet = await screen.findByRole("dialog", { name: "Forge" });
    expect(within(sheet).getByRole("tablist")).toBeInTheDocument();
    expect(history.location.search).toMatch(/panel=/);
    act(() => { history.back(); });
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Forge" })).toBeNull(); });
  });

  it("the compact sheet starts at half height and grows to 92%", async () => {
    open("/team/forge", core(), 390);
    await screen.findByRole("log", { name: /Forge/ });
    fireEvent.click(screen.getByRole("button", { name: "Open Forge's panel" }));
    const sheet = await screen.findByRole("dialog", { name: "Forge" });
    expect(sheet).toHaveAttribute("data-detent", "half");
    fireEvent.click(within(sheet).getByRole("button", { name: "Make taller" }));
    expect(sheet).toHaveAttribute("data-detent", "full");
  });
});

describe("the head and tabs", () => {
  it("shows the face, name, role and the bot's line", async () => {
    open();
    const p = await panel();
    expect(await within(p).findByText("Fixes builds")).toBeInTheDocument();
    expect(within(p).getByRole("img", { name: /Forge/ })).toBeInTheDocument();
    // The line: what it is doing, or that it is free.
    expect(within(p).getByText("Forge is free.")).toBeInTheDocument();
  });

  it("Pin pins the bot at once (ui.prefs pins)", async () => {
    const { c } = open();
    const p = await panel();
    const pin = within(p).getByRole("button", { name: "Pin" });
    // The label says what a press does; a toggle state on top would read "Unpin, pressed".
    expect(pin).not.toHaveAttribute("aria-pressed");
    fireEvent.click(pin);
    expect(await within(p).findByRole("button", { name: "Unpin" })).toHaveAttribute("data-pinned", "true");
    await waitFor(() => { expect(c.seen("ui.prefs.set").at(-1)).toMatchObject({ pins: ["forge"] }); });
  });

  it("has four tabs (P02 adds How it works); arrow keys move between them", async () => {
    open();
    const p = await panel();
    const tabs = within(p).getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["Activity", "Tasks", "Library", "How it works"]);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(tabs[0] as HTMLElement, { key: "ArrowRight" });
    expect(within(p).getByRole("tab", { name: "Tasks" })).toHaveAttribute("aria-selected", "true");
    expect(within(p).getByRole("tab", { name: "Tasks" })).toHaveFocus();
  });
});

describe("Activity", () => {
  it("a suggestion hides at once with Undo; Core hears of it when the Undo has run out", async () => {
    const { c } = open("/team/forge", core({ panel: { suggestions: [{ id: "msg-1", kind: "message", text: "Read the build log" }] } }));
    const p = await panel();
    const list = await within(p).findByRole("list", { name: "Suggestions" });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(within(list).getByRole("button", { name: "Hide: Read the build log" }));
    expect(within(p).queryByText("Read the build log")).toBeNull();
    expect(await screen.findByText("Suggestion hidden")).toBeInTheDocument();
    expect(c.seen("bots.suggestion.hide")).toEqual([]);
    act(() => { vi.advanceTimersByTime(6_100); });
    await waitFor(() => { expect(sent(c, "bots.suggestion.hide")).toEqual([{ id: "forge", suggestion_id: "msg-1" }]); });
  });

  it("Undo on a hidden suggestion brings it back and tells Core nothing", async () => {
    const { c } = open("/team/forge", core({ panel: { suggestions: [{ id: "msg-1", kind: "message", text: "Read the build log" }] } }));
    const p = await panel();
    fireEvent.click(await within(p).findByRole("button", { name: "Hide: Read the build log" }));
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    expect(await within(p).findByText("Read the build log")).toBeInTheDocument();
    expect(c.seen("bots.suggestion.hide")).toEqual([]);
  });

  it("a suggestion Core refused to hide comes back, with a toast", async () => {
    const c = core({ panel: { suggestions: [{ id: "msg-1", kind: "message", text: "Read the build log" }] } });
    c.handle("bots.suggestion.hide", () => ({ error: { code: "unavailable", message: "Core is busy" } }));
    open("/team/forge", c);
    const p = await panel();
    const hide = await within(p).findByRole("button", { name: "Hide: Read the build log" });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(hide);
    act(() => { vi.advanceTimersByTime(6_100); });
    expect(await within(p).findByText("Read the build log")).toBeInTheDocument();
    expect(await screen.findByText(/couldn't hide/i)).toBeInTheDocument();
  });

  it("tapping a message suggestion sends it to the bot's chat; an approval opens its sheet", async () => {
    const { c, history } = open("/team/forge", core({ panel: { suggestions: [{ id: "msg-1", kind: "message", text: "Read the build log" }, { id: "ap1", kind: "approval", text: "Push to main?" }] } }));
    const p = await panel();
    fireEvent.click(await within(p).findByRole("button", { name: "Read the build log" }));
    await waitFor(() => { expect(c.seen("session.send").at(-1)).toMatchObject({ session_id: "s_forge", text: "Read the build log" }); });
    fireEvent.click(within(p).getByRole("button", { name: "Push to main?" }));
    await waitFor(() => { expect(history.location.search).toMatch(/approval=ap1/); });
  });

  it("the computer is a placeholder with its state: Asleep, Awake, Working", async () => {
    const c = core({ panel: { computer: { state: "none" } } });
    open("/team/forge", c);
    const p = await panel();
    const computer = await within(p).findByRole("figure", { name: "Forge's computer" });
    expect(computer).toHaveTextContent("Asleep");
    c.handle("bots.panel", (q) => ({ bot: { id: q.id, name: "Forge" }, computer: { state: "awake", session_id: "s_forge" }, activity: { label: "Idle" } }));
    act(() => { c.emit("bots.changed", { id: "forge" }); });
    await waitFor(() => { expect(computer).toHaveTextContent("Awake"); });
    act(() => { c.emit("session.event", { session_id: "s_forge", seq: 1, ts: Date.now(), ev: { kind: "turn_started" } }); });
    await waitFor(() => { expect(within(p).getByRole("figure", { name: "Forge's computer" })).toHaveTextContent("Working"); });
  });

  it("says which brain it thinks with, and its coding on your laptop", async () => {
    const jobs = [
      { id: "j1", session_id: "s_forge", title: "Fix CI", state: "running", agent: "claude", agent_label: "Claude Code", device_name: "laptop", device_online: true, active: true },
      { id: "j2", session_id: "s_forge", title: "Bump deps", state: "queued", agent: "codex", agent_label: "Codex", device_name: "laptop", device_online: true, active: true },
    ];
    open("/team/forge", core({ jobs }));
    const p = await panel();
    expect(await within(p).findByText("Thinks with gpt-5.5 on cindro-core")).toBeInTheDocument();
    expect(within(p).getByText("Coding on your laptop")).toBeInTheDocument();
    expect(within(p).getByText("1/2 running")).toBeInTheDocument();
  });

  it("the action history says each state in plain words, and Cancel cancels", async () => {
    const actions = [
      { action_id: "a1", status: "executing", tool: "shell", label: "Run the tests", can_cancel: true, error: "", created_at: 3 },
      { action_id: "a2", status: "awaiting_approval", tool: "git", label: "Push to main", can_cancel: true, error: "", created_at: 2 },
      { action_id: "a3", status: "completed", tool: "read", label: "Read the log", can_cancel: false, error: "", created_at: 1 },
      { action_id: "a4", status: "denied", tool: "rm", label: "Delete the cache", can_cancel: false, error: "", created_at: 0 },
      { action_id: "a5", status: "uncertain", tool: "net", label: "Upload the build", can_cancel: false, error: "", created_at: 0 },
    ];
    const { c } = open("/team/forge", core({ actions }));
    const p = await panel();
    await within(p).findByText("Run the tests");
    const list = await within(p).findByRole("list", { name: "What Forge did" });
    expect(within(list).getByText("Run the tests").closest("li")).toHaveTextContent("Working on it");
    expect(within(list).getByText("Push to main").closest("li")).toHaveTextContent("Waiting for your OK");
    expect(within(list).getByText("Read the log").closest("li")).toHaveTextContent("Done");
    expect(within(list).getByText("Delete the cache").closest("li")).toHaveTextContent("Not allowed");
    expect(within(list).getByText("Upload the build").closest("li")).toHaveTextContent("Not sure it finished");
    expect(within(list).getAllByRole("button", { name: /^Cancel/ })).toHaveLength(2);
    fireEvent.click(within(list).getByRole("button", { name: "Cancel: Run the tests" }));
    await waitFor(() => { expect(sent(c, "action.cancel")).toEqual([{ action_id: "a1" }]); });
    expect(c.seen("action.list").at(-1)).toMatchObject({ session_id: "s_forge" });
  });

  it("an action.updated event reads the history again", async () => {
    const c = core();
    open("/team/forge", c);
    const p = await panel();
    await within(p).findByText(/hasn't done anything yet/);
    c.handle("action.list", () => ({ actions: [{ action_id: "a9", status: "queued", tool: "x", label: "Tidy up", can_cancel: true, error: "" }], metrics: {} }));
    act(() => { c.emit("action.updated", { action_id: "a9", session_id: "s_forge", status: "queued" }); });
    expect(await within(p).findByText("Tidy up")).toBeInTheDocument();
  });
});

describe("Tasks", () => {
  it("gives the bot a task now (task.create with the bot as owner)", async () => {
    const { c } = open();
    const panelTab = await tab("Tasks");
    fireEvent.change(within(panelTab).getByRole("textbox", { name: "Give Forge a task" }), { target: { value: "Tidy the downloads" } });
    fireEvent.click(within(panelTab).getByRole("button", { name: "Start now" }));
    await waitFor(() => { expect(sent(c, "task.create")).toEqual([{ title: "Tidy the downloads", prompt: "Tidy the downloads", owner_agent: "forge", idempotency_key: expect.any(String) as string }]); });
    expect(await within(panelTab).findByText("Tidy the downloads")).toBeInTheDocument();
  });

  it("or later: In an hour sets not_before", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    const { c } = open();
    const panelTab = await tab("Tasks");
    fireEvent.change(within(panelTab).getByRole("textbox", { name: "Give Forge a task" }), { target: { value: "Back up photos" } });
    fireEvent.click(within(panelTab).getByRole("button", { name: "Later" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "In an hour" }));
    await waitFor(() => { expect(c.seen("task.create").at(-1)).toMatchObject({ owner_agent: "forge", spec: { not_before: 1_000_000 + 3_600_000 } }); });
  });

  it("lists this bot's tasks only, with plain state chips and Cancel", async () => {
    const tasks = [
      { id: "w1", title: "Fix CI", status: "running", owner_agent: "forge", session_id: "", spec: {} },
      { id: "w2", title: "Back up photos", status: "pending", owner_agent: "forge", session_id: "", spec: { not_before: 9_999_999_999_999 } },
      { id: "w3", title: "Someone else's", status: "pending", owner_agent: "scout", session_id: "", spec: {} },
      { id: "w4", title: "From its chat", status: "done", owner_agent: "", session_id: "s_forge", spec: {} },
    ];
    const { c } = open("/team/forge", core({ tasks }));
    const panelTab = await tab("Tasks");
    const list = await within(panelTab).findByRole("list", { name: "Forge's tasks" });
    expect(within(list).queryByText("Someone else's")).toBeNull();
    expect(within(list).getByText("Fix CI").closest("li")).toHaveTextContent("Working");
    expect(within(list).getByText("Back up photos").closest("li")).toHaveTextContent(/Starts/);
    expect(within(list).getByText("From its chat").closest("li")).toHaveTextContent("Done");
    fireEvent.click(within(list).getByRole("button", { name: "Cancel: Fix CI" }));
    await waitFor(() => { expect(sent(c, "task.cancel")).toEqual([{ id: "w1" }]); });
  });

  it("shows the bot's holds", async () => {
    open("/team/forge", core({ holds: [{ id: 1, target: "forge", reason: "Waiting for the release", until: 9_999_999_999_999 }] }));
    const panelTab = await tab("Tasks");
    const holds = await within(panelTab).findByRole("list", { name: "On hold" });
    expect(holds).toHaveTextContent("Waiting for the release");
  });

  it("an empty task list leads to giving it one", async () => {
    open();
    const panelTab = await tab("Tasks");
    expect(await within(panelTab).findByText("Forge has no tasks")).toBeInTheDocument();
  });
});

describe("Library", () => {
  it("every list has an empty state with an action (DoD)", async () => {
    open("/team/forge", core({ files: [] }));
    const lib = await tab("Library");
    for (const [name, title, action] of [
      ["Files", "No files yet", "Upload a file"],
      ["Memory", "Forge hasn't remembered anything yet", "Tell Forge something"],
      ["Skills", "No skills yet", "Ask Cindro for one"],
      ["Notes", "No notes yet", "Add a note"],
    ] as const) {
      const section = await within(lib).findByRole("region", { name });
      expect(await within(section).findByText(title)).toBeInTheDocument();
      await waitFor(() => { expect(within(section).getByRole("button", { name: action })).toBeEnabled(); });
    }
    expect(within(lib).getByRole("searchbox", { name: "Search Forge's library" })).toBeInTheDocument();
  });

  it("one search filters every list, and says when nothing matches", async () => {
    open("/team/forge", core({
      notes: [{ id: "n1", title: "Groceries", body: "milk", updated: 1 }, { id: "n2", title: "Trip", body: "Lisbon", updated: 2 }],
      memories: [{ id: "m1", text: "Likes oat milk", kind: "fact" }, { id: "m2", text: "Works at night", kind: "fact" }],
      skills: [{ name: "planning", description: "Plans a project" }],
    }));
    const lib = await tab("Library");
    await within(lib).findByText("Trip");
    fireEvent.change(within(lib).getByRole("searchbox", { name: "Search Forge's library" }), { target: { value: "milk" } });
    const notes = within(lib).getByRole("region", { name: "Notes" });
    const memory = within(lib).getByRole("region", { name: "Memory" });
    const skills = within(lib).getByRole("region", { name: "Skills" });
    expect(within(notes).getByText("Groceries")).toBeInTheDocument();
    // Rows that no longer match fade out (their exit), then go.
    await waitFor(() => { expect(within(notes).queryByText("Trip")).toBeNull(); });
    expect(within(memory).getByText("Likes oat milk")).toBeInTheDocument();
    await waitFor(() => { expect(within(memory).queryByText("Works at night")).toBeNull(); });
    expect(within(skills).getByText(/Nothing matches/)).toBeInTheDocument();
    fireEvent.click(within(skills).getByRole("button", { name: "Clear search" }));
    expect(within(lib).getByRole("searchbox", { name: "Search Forge's library" })).toHaveValue("");
  });

  it("files: folders from the root down, with a breadcrumb", async () => {
    open();
    const lib = await tab("Library");
    const files = await within(lib).findByRole("region", { name: "Files" });
    fireEvent.click(await within(files).findByRole("button", { name: "Open folder notes" }));
    expect(await within(files).findByText("hello.txt")).toBeInTheDocument();
    expect(within(files).queryByText("top.md")).toBeNull();
    fireEvent.click(within(within(files).getByRole("navigation", { name: "Folder" })).getByRole("button", { name: "Forge" }));
    expect(await within(files).findByText("top.md")).toBeInTheDocument();
  });

  it("a download is checked against its sha256 before it is saved", async () => {
    const save = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
    vi.spyOn(URL, "revokeObjectURL").mockReturnValue(undefined);
    const { c } = open();
    const lib = await tab("Library");
    const files = await within(lib).findByRole("region", { name: "Files" });
    fireEvent.click(await within(files).findByRole("button", { name: "Open folder notes" }));
    fireEvent.click(await within(files).findByRole("button", { name: "Download hello.txt" }));
    await waitFor(() => { expect(save).toHaveBeenCalledTimes(1); });
    expect(c.seen("workspace.read")).toEqual([{ bot: "forge", path: "notes/hello.txt" }]);
  });

  it("a download whose bytes don't match is an error, never a file", async () => {
    const save = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
    const c = core();
    c.handle("workspace.read", () => ({ path: "notes/hello.txt", data_b64: btoa("tampered"), sha256: HELLO_SHA }));
    open("/team/forge", c);
    const lib = await tab("Library");
    const files = await within(lib).findByRole("region", { name: "Files" });
    fireEvent.click(await within(files).findByRole("button", { name: "Open folder notes" }));
    fireEvent.click(await within(files).findByRole("button", { name: "Download hello.txt" }));
    expect(await screen.findByText(/changed on the way/i)).toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
  });

  it("upload: a file too big is refused before sending; one that fits is written create-only", async () => {
    const { c } = open();
    const lib = await tab("Library");
    const files = await within(lib).findByRole("region", { name: "Files" });
    const input = within(files).getByLabelText("Upload a file");
    const big = new File(["x"], "big.bin");
    Object.defineProperty(big, "size", { value: 17 * 1024 * 1024 });
    fireEvent.change(input, { target: { files: [big] } });
    expect(await screen.findByText(/too big/i)).toBeInTheDocument();
    expect(c.seen("workspace.write")).toHaveLength(0);
    fireEvent.change(input, { target: { files: [new File([HELLO], "hi.txt")] } });
    await waitFor(() => { expect(sent(c, "workspace.write")).toEqual([{ bot: "forge", path: "hi.txt", data_b64: btoa(HELLO), base_sha: "" }]); });
  });

  it("on the phone, files come from the mobile roots and page with after", async () => {
    const c = core();
    c.handle("workspace.mobile.roots", () => ({ roots: [{ id: "r_forge", name: "Forge", owner: "forge", can_upload: true }, { id: "r_exec", name: "Cindro", owner: "exec", can_upload: true }] }));
    c.handle("workspace.mobile.entries", (p) => p.after
      ? { entries: [{ name: "b.txt", directory: false, size: 3 }], next: "" }
      : { entries: [{ name: "a.txt", directory: false, size: 3 }], next: "a.txt" });
    open("/team/forge", c, 1280, true);
    const lib = await tab("Library");
    const files = await within(lib).findByRole("region", { name: "Files" });
    expect(await within(files).findByText("a.txt")).toBeInTheDocument();
    expect(c.seen("workspace.manifest")).toHaveLength(0);
    fireEvent.click(within(files).getByRole("button", { name: "Show more" }));
    expect(await within(files).findByText("b.txt")).toBeInTheDocument();
    expect(c.seen("workspace.mobile.entries").at(-1)).toEqual({ root_id: "r_forge", directory: "", after: "a.txt" });
    expect(within(files).queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("on the phone an upload over 11 MiB is refused before sending", async () => {
    const c = core();
    c.handle("workspace.mobile.roots", () => ({ roots: [{ id: "r_forge", name: "Forge", owner: "forge", can_upload: true }] }));
    c.handle("workspace.mobile.entries", () => ({ entries: [], next: "" }));
    c.handle("workspace.mobile.upload", () => ({ sha256: "x" }));
    open("/team/forge", c, 1280, true);
    const lib = await tab("Library");
    const files = await within(lib).findByRole("region", { name: "Files" });
    const big = new File(["x"], "big.bin");
    Object.defineProperty(big, "size", { value: 12 * 1024 * 1024 });
    fireEvent.change(within(files).getByLabelText("Upload a file"), { target: { files: [big] } });
    expect(await screen.findByText(/too big/i)).toBeInTheDocument();
    expect(c.seen("workspace.mobile.upload")).toHaveLength(0);
  });
});

describe("Notes", () => {
  const notesOf = async () => {
    const lib = await tab("Library");
    return within(lib).findByRole("region", { name: "Notes" });
  };

  it("a new note shows at once and is saved (notes.put)", async () => {
    const c = core();
    c.handle("notes.put", () => c.defer());
    open("/team/forge", c);
    const notes = await notesOf();
    fireEvent.click(await within(notes).findByRole("button", { name: "Add a note" }));
    fireEvent.change(within(notes).getByRole("textbox", { name: "Title" }), { target: { value: "Groceries" } });
    fireEvent.change(within(notes).getByRole("textbox", { name: "Note" }), { target: { value: "milk" } });
    fireEvent.click(within(notes).getByRole("button", { name: "Save" }));
    expect(await within(notes).findByText("Groceries")).toBeInTheDocument();
    expect(sent(c, "notes.put")).toEqual([{ title: "Groceries", body: "milk" }]);
    act(() => { c.settle("notes.put", { id: "n1" }); });
  });

  it("a note Core refuses goes away again with Core's words, and the editor opens with what was typed", async () => {
    const c = core();
    c.handle("notes.put", () => ({ error: { code: "bad_request", message: "Notes cannot hold credentials." } }));
    open("/team/forge", c);
    const notes = await notesOf();
    fireEvent.click(await within(notes).findByRole("button", { name: "Add a note" }));
    fireEvent.change(within(notes).getByRole("textbox", { name: "Title" }), { target: { value: "Key" } });
    fireEvent.change(within(notes).getByRole("textbox", { name: "Note" }), { target: { value: "sk-123" } });
    fireEvent.click(within(notes).getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/Notes cannot hold credentials/)).toBeInTheDocument();
    await waitFor(() => { expect(within(notes).getByRole("textbox", { name: "Title" })).toHaveValue("Key"); });
    expect(within(notes).getByRole("textbox", { name: "Note" })).toHaveValue("sk-123");
    expect(within(notes).queryByRole("list", { name: "Notes" })).toBeNull();
  });

  it("edit saves with the note's id", async () => {
    const { c } = open("/team/forge", core({ notes: [{ id: "n1", title: "Groceries", body: "milk", updated: 1 }] }));
    const notes = await notesOf();
    fireEvent.click(await within(notes).findByRole("button", { name: "Edit Groceries" }));
    fireEvent.change(within(notes).getByRole("textbox", { name: "Note" }), { target: { value: "milk, eggs" } });
    fireEvent.click(within(notes).getByRole("button", { name: "Save" }));
    expect(await within(notes).findByText("milk, eggs")).toBeInTheDocument();
    await waitFor(() => { expect(sent(c, "notes.put")).toEqual([{ id: "n1", title: "Groceries", body: "milk, eggs" }]); });
  });

  it("remove is at once with a 6-second Undo; Undo puts it back without removing", async () => {
    const { c } = open("/team/forge", core({ notes: [{ id: "n1", title: "Groceries", body: "milk", updated: 1 }] }));
    const notes = await notesOf();
    fireEvent.click(await within(notes).findByRole("button", { name: "Remove Groceries" }));
    expect(within(notes).queryByText("Groceries")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    expect(await within(notes).findByText("Groceries")).toBeInTheDocument();
    expect(c.seen("notes.remove")).toHaveLength(0);
  });

  it("remove without Undo removes it in Core", async () => {
    const { c } = open("/team/forge", core({ notes: [{ id: "n1", title: "Groceries", body: "milk", updated: 1 }] }));
    const notes = await notesOf();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(await within(notes).findByRole("button", { name: "Remove Groceries" }));
    act(() => { vi.advanceTimersByTime(6_100); });
    await waitFor(() => { expect(sent(c, "notes.remove")).toEqual([{ id: "n1" }]); });
  });

  it("notes.changed from another app reads the list again", async () => {
    const c = core();
    open("/team/forge", c);
    const notes = await notesOf();
    await within(notes).findByText(/No notes yet/);
    c.handle("notes.list", () => ({ notes: [{ id: "n9", title: "From the phone", body: "", updated: 3 }], size: 0, max: 16000, version: "v2" }));
    act(() => { c.emit("notes.changed", { version: "v2" }); });
    expect(await within(notes).findByText("From the phone")).toBeInTheDocument();
  });
});

// ------------------------------------------------------------------ S08 review fixes

const refuse = (code: string, message = "No.") => () => ({ error: { code, message } });

describe("the head (review fixes)", () => {
  it("the face says hi, and the name is the panel's heading", async () => {
    open();
    const p = await panel();
    expect(within(p).getByRole("button", { name: "Say hi to Forge" })).toBeInTheDocument();
    expect(within(p).getByRole("heading", { level: 2, name: "Forge" })).toHaveAttribute("tabindex", "-1");
  });

  it("a pin Core refused says so, with Try again", async () => {
    const c = core();
    c.handle("ui.prefs.set", refuse("unavailable"));
    open("/team/forge", c);
    const p = await panel();
    fireEvent.click(within(p).getByRole("button", { name: "Pin" }));
    expect(await screen.findByText("Couldn't pin that.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("each bot keeps the tab it was left on", async () => {
    const { history } = open();
    await tab("Tasks");
    act(() => { history.push("/team/exec"); });
    const exec = await screen.findByRole("region", { name: "Cindro's panel" });
    expect(within(exec).getByRole("tab", { name: "Activity" })).toHaveAttribute("aria-selected", "true");
    act(() => { history.push("/team/forge"); });
    const p = await panel();
    expect(within(p).getByRole("tab", { name: "Tasks" })).toHaveAttribute("aria-selected", "true");
  });

  it("the sheet keeps the tab too", async () => {
    open("/team/forge", core(), 390);
    await screen.findByRole("log", { name: /Forge/ });
    fireEvent.click(screen.getByRole("button", { name: "Open Forge's panel" }));
    let sheet = await screen.findByRole("dialog", { name: "Forge" });
    fireEvent.click(within(sheet).getByRole("tab", { name: "Library" }));
    fireEvent.click(within(sheet).getByRole("button", { name: "Close" }));
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Forge" })).toBeNull(); });
    fireEvent.click(screen.getByRole("button", { name: "Open Forge's panel" }));
    sheet = await screen.findByRole("dialog", { name: "Forge" });
    expect(within(sheet).getByRole("tab", { name: "Library" })).toHaveAttribute("aria-selected", "true");
  });

  it("a sheet open when the window grows closes once, and the side panel is there", async () => {
    const { history } = open("/team/forge", core(), 390);
    await screen.findByRole("log", { name: /Forge/ });
    fireEvent.click(screen.getByRole("button", { name: "Open Forge's panel" }));
    await screen.findByRole("dialog", { name: "Forge" });
    const back = vi.spyOn(history, "back");
    act(() => { setWidth(1280); });
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Forge" })).toBeNull(); });
    act(() => { setWidth(1281); });
    const p = await panel();
    expect(back).toHaveBeenCalledTimes(1);
    expect(within(p).getByRole("heading", { level: 2, name: "Forge" })).toBeInTheDocument();
  });

  it("on large, pressing a teammate starts reading its panel", async () => {
    const { c } = open("/team/forge", core(), 1600);
    const col = await screen.findByRole("navigation", { name: "Your team" });
    fireEvent.pointerDown(within(col).getByRole("link", { name: /Cindro/ }));
    await waitFor(() => { expect(c.seen("bots.panel")).toContainEqual({ id: "exec" }); });
  });
});

describe("Activity (review fixes)", () => {
  it("Now lists all the bot's work; the coding count is over coding only", async () => {
    const jobs = [
      { id: "j1", session_id: "s_forge", title: "Fix CI", state: "running", agent: "claude", agent_label: "Claude Code", device_name: "laptop", device_online: true, active: true },
      { id: "j3", session_id: "s_forge", title: "Sum up the inbox", state: "queued", active: true },
    ];
    open("/team/forge", core({ jobs }));
    const p = await panel();
    const work = await within(p).findByRole("list", { name: "What Forge is working on" });
    expect(within(work).getByText("Fix CI").closest("li")).toHaveTextContent("Working");
    expect(within(work).getByText("Sum up the inbox").closest("li")).toHaveTextContent("Queued");
    expect(within(p).getByText("1/1 running")).toBeInTheDocument();
  });

  it("every action state has its own plain words", async () => {
    const words: Record<string, string> = {
      requested: "Asked", checking: "Checking", awaiting_approval: "Waiting for your OK", queued: "Queued", authorized: "OK'd", executing: "Working on it",
      completed: "Done", denied: "Not allowed", expired: "Timed out", canceled: "Cancelled", failed: "Failed", uncertain: "Not sure it finished",
    };
    const actions = Object.keys(words).map((status, i) => ({ action_id: `a${String(i)}`, status, tool: "t", label: `Step ${status}`, can_cancel: false, error: "", created_at: i }));
    open("/team/forge", core({ actions }));
    const p = await panel();
    await within(p).findByText("Step requested");
    const list = await within(p).findByRole("list", { name: "What Forge did" });
    for (const [status, word] of Object.entries(words)) expect(within(list).getByText(`Step ${status}`).closest("li")).toHaveTextContent(word);
  });

  it.each([
    ["termination_unconfirmed", "Asked it to stop. It may still be finishing."],
    ["stale", "That already ended."],
    ["not_found", "That already ended."],
    ["unavailable", "Couldn't cancel that. Try again."],
  ])("a cancel Core answers with %s says so", async (code, words) => {
    const c = core({ actions: [{ action_id: "a1", status: "executing", tool: "shell", label: "Run the tests", can_cancel: true, error: "", created_at: 1 }] });
    c.handle("action.cancel", refuse(code));
    open("/team/forge", c);
    const p = await panel();
    fireEvent.click(await within(p).findByRole("button", { name: "Cancel: Run the tests" }));
    expect(await screen.findByText(words)).toBeInTheDocument();
  });

  it("while a cancel is on its way, Cancel can't be pressed twice", async () => {
    const c = core({ actions: [{ action_id: "a1", status: "executing", tool: "shell", label: "Run the tests", can_cancel: true, error: "", created_at: 1 }] });
    c.handle("action.cancel", () => c.defer());
    open("/team/forge", c);
    const p = await panel();
    const cancel = await within(p).findByRole("button", { name: "Cancel: Run the tests" });
    fireEvent.click(cancel);
    expect(cancel).toBeDisabled();
    fireEvent.click(cancel);
    expect(c.seen("action.cancel")).toHaveLength(1);
  });

  it("a panel Core couldn't read says so, and Try again reads it again", async () => {
    const c = core();
    c.handle("bots.panel", refuse("unavailable"));
    open("/team/forge", c);
    const p = await panel();
    const alert = await within(p).findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't load Forge's panel");
    const before = c.seen("bots.panel").length;
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(c.seen("bots.panel").length).toBeGreaterThan(before); });
  });
});

describe("Tasks (review fixes)", () => {
  const give = async (text: string) => {
    const panelTab = await tab("Tasks");
    fireEvent.change(within(panelTab).getByRole("textbox", { name: "Give Forge a task" }), { target: { value: text } });
    return panelTab;
  };

  it("a task that errored says Failed and can't be cancelled; an unknown state reads Waiting", async () => {
    const tasks = [
      { id: "w1", title: "Fix CI", status: "error", owner_agent: "forge", session_id: "", spec: {} },
      { id: "w2", title: "Odd one", status: "something_new", owner_agent: "forge", session_id: "", spec: {} },
      { id: "w3", title: "Blocked one", status: "blocked", owner_agent: "forge", session_id: "", spec: {} },
    ];
    open("/team/forge", core({ tasks }));
    const panelTab = await tab("Tasks");
    const list = await within(panelTab).findByRole("list", { name: "Forge's tasks" });
    expect(within(list).getByText("Fix CI").closest("li")).toHaveTextContent("Failed");
    expect(within(list).queryByRole("button", { name: "Cancel: Fix CI" })).toBeNull();
    expect(within(list).getByText("Odd one").closest("li")).toHaveTextContent("Waiting");
    expect(within(list).getByText("Blocked one").closest("li")).toHaveTextContent("Blocked");
  });

  it("a given task says so with Undo; Undo cancels it", async () => {
    const { c } = open();
    const panelTab = await give("Tidy the downloads");
    fireEvent.click(within(panelTab).getByRole("button", { name: "Start now" }));
    expect(await screen.findByText("Gave Forge a task")).toBeInTheDocument();
    await waitFor(() => { expect(c.seen("task.create")).toHaveLength(1); });
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => { expect(sent(c, "task.cancel")).toEqual([{ id: "w_new" }]); });
  });

  it("a give Core refused goes away with Try again, which is the same task (one idempotency_key)", async () => {
    const c = core();
    c.handle("task.create", refuse("unavailable", "Core is busy"));
    open("/team/forge", c);
    const panelTab = await give("Back up photos");
    fireEvent.click(within(panelTab).getByRole("button", { name: "Start now" }));
    expect(await screen.findByText("Couldn't give it that task.")).toBeInTheDocument();
    await waitFor(() => { expect(within(panelTab).queryByText("Back up photos")).toBeNull(); });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(c.seen("task.create")).toHaveLength(2); });
    const [a, b] = c.seen("task.create");
    expect(a?.idempotency_key).toEqual(b?.idempotency_key);
  });

  it("a given task stays listed while Core's list catches up", async () => {
    const { c } = open();
    await panel();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const panelTab = await give("Tidy the downloads");
    fireEvent.click(within(panelTab).getByRole("button", { name: "Start now" }));
    await waitFor(() => { expect(c.seen("task.create")).toHaveLength(1); });
    const reads = c.seen("task.list").length;
    act(() => { vi.advanceTimersByTime(5_100); });
    await waitFor(() => { expect(c.seen("task.list").length).toBeGreaterThan(reads); });
    expect(within(panelTab).getByText("Tidy the downloads")).toBeInTheDocument();
  });

  it("Later: arrows move through the times, Escape closes and goes back to Later", async () => {
    open();
    const panelTab = await give("Back up photos");
    const later = within(panelTab).getByRole("button", { name: "Later" });
    fireEvent.click(later);
    const menu = await screen.findByRole("menu");
    const items = within(menu).getAllByRole("menuitem");
    await waitFor(() => { expect(items[0]).toHaveFocus(); });
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(items[1]).toHaveFocus();
    fireEvent.keyDown(menu, { key: "End" });
    expect(items.at(-1)).toHaveFocus();
    fireEvent.keyDown(menu, { key: "Home" });
    expect(items[0]).toHaveFocus();
    fireEvent.keyDown(menu, { key: "Escape" });
    await waitFor(() => { expect(screen.queryByRole("menu")).toBeNull(); });
    expect(later).toHaveFocus();
  });

  it("This evening is 6 pm, and is not offered after 6 pm", async () => {
    const afternoon = new Date(2026, 5, 1, 14, 0, 0, 0).getTime();
    vi.spyOn(Date, "now").mockReturnValue(afternoon);
    const { c } = open();
    let panelTab = await give("Back up photos");
    fireEvent.click(within(panelTab).getByRole("button", { name: "Later" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "This evening" }));
    await waitFor(() => { expect(c.seen("task.create").at(-1)).toMatchObject({ spec: { not_before: new Date(2026, 5, 1, 18, 0, 0, 0).getTime() } }); });
    cleanup();
    vi.spyOn(Date, "now").mockReturnValue(new Date(2026, 5, 1, 19, 0, 0, 0).getTime());
    const again = open();
    panelTab = await give("Back up photos");
    fireEvent.click(within(panelTab).getByRole("button", { name: "Later" }));
    const menu = await screen.findByRole("menu");
    expect(within(menu).queryByRole("menuitem", { name: "This evening" })).toBeNull();
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Tomorrow morning" }));
    await waitFor(() => { expect(again.c.seen("task.create").at(-1)).toMatchObject({ spec: { not_before: new Date(2026, 5, 2, 9, 0, 0, 0).getTime() } }); });
  });

  it("holds that have run out are not shown, and holds are read again while shown", async () => {
    const { c } = open("/team/forge", core({ holds: [
      { id: 1, target: "forge", reason: "Waiting for the release", until: 9_999_999_999_999 },
      { id: 2, target: "forge", reason: "Long over", until: 1_000 },
    ] }));
    await panel();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const panelTab = await tab("Tasks");
    const holds = await within(panelTab).findByRole("list", { name: "On hold" });
    expect(holds).toHaveTextContent("Waiting for the release");
    expect(holds).not.toHaveTextContent("Long over");
    const reads = c.seen("ledger.list").length;
    act(() => { vi.advanceTimersByTime(5_100); });
    await waitFor(() => { expect(c.seen("ledger.list").length).toBeGreaterThan(reads); });
  });

  it("a task list Core couldn't read says so, with Try again", async () => {
    const c = core();
    c.handle("task.list", refuse("unavailable"));
    open("/team/forge", c);
    const panelTab = await tab("Tasks");
    const alert = await within(panelTab).findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't load the tasks");
    expect(within(alert).getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});

describe("Library (review fixes)", () => {
  const filesOf = async () => {
    const lib = await tab("Library");
    return within(lib).findByRole("region", { name: "Files" });
  };

  it("a bot with no folder says so, and asks Cindro to make one", async () => {
    const c = core();
    c.handle("workspace.list", () => ({ roots: [] }));
    const { history } = open("/team/forge", c);
    const files = await filesOf();
    expect(await within(files).findByText("Forge has no folder yet")).toBeInTheDocument();
    const ask = within(files).getByRole("button", { name: "Ask Cindro to make one" });
    await waitFor(() => { expect(ask).toBeEnabled(); });
    fireEvent.click(ask);
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
    expect(await screen.findByRole("combobox", { name: "Message Cindro" })).toHaveValue("Make a folder for Forge ");
  });

  it("on the phone, a bot with no root of its own says so too", async () => {
    const c = core();
    c.handle("workspace.mobile.roots", () => ({ roots: [{ id: "r_exec", name: "Cindro", owner: "exec", can_upload: true }] }));
    open("/team/forge", c, 1280, true);
    const files = await filesOf();
    expect(await within(files).findByText("Forge has no folder yet")).toBeInTheDocument();
    expect(within(files).getByRole("button", { name: "Ask Cindro to make one" })).toBeInTheDocument();
  });

  it("the breadcrumb starts at the folder's own name", async () => {
    const c = core();
    c.handle("workspace.list", (p) => ({ roots: [{ id: `primary-${String(p.bot)}`, name: "Forge's desk", owner: p.bot, owner_access: "read_write" }] }));
    open("/team/forge", c);
    const files = await filesOf();
    const crumbs = await within(files).findByRole("navigation", { name: "Folder" });
    expect(within(crumbs).getByRole("button", { name: "Forge's desk" })).toHaveAttribute("aria-current", "location");
  });

  it("search finds a file in any folder, and says where it is", async () => {
    open();
    const files = await filesOf();
    await within(files).findByText("top.md");
    const lib = within(screen.getByRole("region", { name: "Forge's panel" })).getByRole("tabpanel");
    fireEvent.change(within(lib).getByRole("searchbox", { name: "Search Forge's library" }), { target: { value: "hello" } });
    const row = (await within(files).findByText("hello.txt")).closest("li");
    expect(row).toHaveTextContent("notes · 11 B");
  });

  it("a folder Core lists only part of says so, with a way to ask for a file", async () => {
    const c = core();
    c.handle("workspace.manifest", () => ({ root: "/w", files: [{ path: "a.txt", size: 1, mtime: 1, sha256: "x" }], truncated: true, skipped: [] }));
    open("/team/forge", c);
    const files = await filesOf();
    expect(await within(files).findByText("Some files aren't shown here")).toBeInTheDocument();
    expect(within(files).getByRole("button", { name: "Ask Forge for a file" })).toBeInTheDocument();
  });

  it("a synced folder says where its files are", async () => {
    const c = core();
    c.handle("workspace.manifest", () => ({ root: "/w", files: [], truncated: false, transport: "syncthing" }));
    open("/team/forge", c);
    const files = await filesOf();
    expect(await within(files).findByText("This folder is synced to this computer")).toBeInTheDocument();
  });

  it("an upload Core finds too big says so; while one is on its way, Upload waits", async () => {
    const c = core();
    c.handle("workspace.write", () => c.defer());
    open("/team/forge", c);
    const files = await filesOf();
    await within(files).findByText("top.md");
    fireEvent.change(within(files).getByLabelText("Upload a file"), { target: { files: [new File([HELLO], "hi.txt")] } });
    const busy = await within(files).findByRole("button", { name: "Uploading…" });
    expect(busy).toBeDisabled();
    await waitFor(() => { expect(c.seen("workspace.write")).toHaveLength(1); });
    act(() => { c.settle("workspace.write", { error: { code: "too_large", message: "too large" } }); });
    expect(await screen.findByText(/too big/i)).toBeInTheDocument();
    expect(await within(files).findByRole("button", { name: "Upload a file" })).toBeEnabled();
  });

  it("on the phone a name already there is a plain conflict, and a download that doesn't match is never saved", async () => {
    const save = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
    const c = core();
    c.handle("workspace.mobile.roots", () => ({ roots: [{ id: "r_forge", name: "Forge", owner: "forge", can_upload: true }] }));
    c.handle("workspace.mobile.entries", () => ({ entries: [{ name: "a.txt", directory: false, size: 5 }], next: "" }));
    c.handle("workspace.mobile.upload", refuse("conflict"));
    c.handle("workspace.mobile.read", () => ({ data_b64: btoa("tampered"), sha256: HELLO_SHA, size: 8 }));
    open("/team/forge", c, 1280, true);
    const files = await filesOf();
    fireEvent.click(await within(files).findByRole("button", { name: "Download a.txt" }));
    expect(await screen.findByText(/changed on the way/i)).toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
    fireEvent.change(within(files).getByLabelText("Upload a file"), { target: { files: [new File([HELLO], "a.txt")] } });
    expect(await screen.findByText(/already there/i)).toBeInTheDocument();
  });

  it("on the phone, what it remembers is read again each time the Library opens", async () => {
    const { c } = open("/team/forge", core(), 1280, true);
    await tab("Library");
    await waitFor(() => { expect(c.seen("memory.list").length).toBeGreaterThan(0); });
    const reads = c.seen("memory.list").length;
    await tab("Activity");
    await tab("Library");
    await waitFor(() => { expect(c.seen("memory.list").length).toBeGreaterThan(reads); });
  });

  it("Tell Forge something starts its chat with the words, keeping what was typed", async () => {
    open();
    const box = await screen.findByRole("combobox", { name: "Message Forge" });
    fireEvent.change(box, { target: { value: "and the dog's name" } });
    const lib = await tab("Library");
    const memory = within(lib).getByRole("region", { name: "Memory" });
    const tell = await within(memory).findByRole("button", { name: "Tell Forge something" });
    fireEvent.click(tell);
    await waitFor(() => { expect(screen.getByRole("combobox", { name: "Message Forge" })).toHaveValue("Remember that and the dog's name"); });
  });

  it("Ask Cindro from the sheet replaces the sheet's place in history", async () => {
    const { history } = open("/team/forge", core(), 390);
    await screen.findByRole("log", { name: /Forge/ });
    fireEvent.click(screen.getByRole("button", { name: "Open Forge's panel" }));
    const sheet = await screen.findByRole("dialog", { name: "Forge" });
    fireEvent.click(within(sheet).getByRole("tab", { name: "Library" }));
    const replace = vi.spyOn(history, "replace");
    const ask = await within(sheet).findByRole("button", { name: "Ask Cindro for one" });
    await waitFor(() => { expect(ask).toBeEnabled(); });
    fireEvent.click(ask);
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
    expect(replace).toHaveBeenCalled();
  });

  it("notes Core couldn't read say so, with Try again", async () => {
    const c = core();
    c.handle("notes.list", refuse("unavailable"));
    open("/team/forge", c);
    const lib = await tab("Library");
    const notes = within(lib).getByRole("region", { name: "Notes" });
    const alert = await within(notes).findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't load the notes");
  });
});

describe("Notes (review fixes)", () => {
  const notesOf = async () => {
    const lib = await tab("Library");
    return within(lib).findByRole("region", { name: "Notes" });
  };
  const groceries = { notes: [{ id: "n1", title: "Groceries", body: "milk", updated: 1 }] };

  it("a note with only a title can't be saved yet, and says why", async () => {
    open();
    const notes = await notesOf();
    fireEvent.click(await within(notes).findByRole("button", { name: "Add a note" }));
    fireEvent.change(within(notes).getByRole("textbox", { name: "Title" }), { target: { value: "Groceries" } });
    expect(within(notes).getByRole("button", { name: "Save" })).toBeDisabled();
    expect(within(notes).getByText("Write the note too, then Save.")).toBeInTheDocument();
  });

  it("a new note says Saved with Undo; Undo removes it", async () => {
    const { c } = open();
    const notes = await notesOf();
    fireEvent.click(await within(notes).findByRole("button", { name: "Add a note" }));
    fireEvent.change(within(notes).getByRole("textbox", { name: "Title" }), { target: { value: "Groceries" } });
    fireEvent.change(within(notes).getByRole("textbox", { name: "Note" }), { target: { value: "milk" } });
    fireEvent.click(within(notes).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Saved “Groceries”")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => { expect(sent(c, "notes.remove")).toEqual([{ id: "n1" }]); });
  });

  it("while a new note waits for Core it can't be edited or removed", async () => {
    const c = core();
    c.handle("notes.put", () => c.defer());
    open("/team/forge", c);
    const notes = await notesOf();
    fireEvent.click(await within(notes).findByRole("button", { name: "Add a note" }));
    fireEvent.change(within(notes).getByRole("textbox", { name: "Title" }), { target: { value: "Groceries" } });
    fireEvent.change(within(notes).getByRole("textbox", { name: "Note" }), { target: { value: "milk" } });
    fireEvent.click(within(notes).getByRole("button", { name: "Save" }));
    expect(await within(notes).findByRole("button", { name: "Edit Groceries" })).toBeDisabled();
    expect(within(notes).getByRole("button", { name: "Remove Groceries" })).toBeDisabled();
    act(() => { c.settle("notes.put", { id: "n1" }); });
  });

  it("an edit Core refuses puts the note back as it was", async () => {
    const c = core(groceries);
    c.handle("notes.put", refuse("bad_request", "Too long."));
    open("/team/forge", c);
    const notes = await notesOf();
    fireEvent.click(await within(notes).findByRole("button", { name: "Edit Groceries" }));
    fireEvent.change(within(notes).getByRole("textbox", { name: "Note" }), { target: { value: "milk, eggs" } });
    fireEvent.click(within(notes).getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/Too long/)).toBeInTheDocument();
    fireEvent.click(within(notes).getByRole("button", { name: "Cancel" }));
    expect(await within(notes).findByText("milk")).toBeInTheDocument();
    expect(within(notes).queryByText("milk, eggs")).toBeNull();
  });

  it("a remove Core refuses brings the note back, with Try again", async () => {
    const c = core(groceries);
    c.handle("notes.remove", refuse("unavailable"));
    open("/team/forge", c);
    const notes = await notesOf();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(await within(notes).findByRole("button", { name: "Remove Groceries" }));
    act(() => { vi.advanceTimersByTime(6_100); });
    expect(await screen.findByText("Couldn't remove that note. It's back.")).toBeInTheDocument();
    expect(await within(notes).findByText("Groceries")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("a remove still happens after leaving the Library, and Undo still works there", async () => {
    const { c } = open("/team/forge", core({ notes: [{ id: "n1", title: "Groceries", body: "milk", updated: 1 }, { id: "n2", title: "Trip", body: "Lisbon", updated: 2 }] }));
    let notes = await notesOf();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(await within(notes).findByRole("button", { name: "Remove Groceries" }));
    await tab("Tasks");
    act(() => { vi.advanceTimersByTime(6_100); });
    await waitFor(() => { expect(sent(c, "notes.remove")).toEqual([{ id: "n1" }]); });
    notes = await notesOf();
    fireEvent.click(await within(notes).findByRole("button", { name: "Remove Trip" }));
    await tab("Activity");
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    notes = await notesOf();
    expect(await within(notes).findByText("Trip")).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(6_100); });
    expect(sent(c, "notes.remove")).toEqual([{ id: "n1" }]);
  });
});
