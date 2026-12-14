/**
 * S08 the bot panel through the real app and a FakeCore shaped like a live jarvisd (PLAN S08
 * build notes): on a bot's page the side slot is its panel (head, Activity, Tasks, Library);
 * on compact the header face opens it as a sheet.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
    expect(within(p).getByText("Fixes builds")).toBeInTheDocument();
    expect(within(p).getByRole("img", { name: /Forge/ })).toBeInTheDocument();
  });

  it("Pin pins the bot at once (ui.prefs pins)", async () => {
    const { c } = open();
    const p = await panel();
    const pin = within(p).getByRole("button", { name: "Pin" });
    expect(pin).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(pin);
    await waitFor(() => { expect(within(p).getByRole("button", { name: "Pin" })).toHaveAttribute("aria-pressed", "true"); });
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
  it("a suggestion hides at once (bots.suggestion.hide)", async () => {
    const { c } = open("/team/forge", core({ panel: { suggestions: [{ id: "msg-1", kind: "message", text: "Read the build log" }] } }));
    const p = await panel();
    const list = await within(p).findByRole("list", { name: "Suggestions" });
    fireEvent.click(within(list).getByRole("button", { name: "Hide: Read the build log" }));
    expect(within(p).queryByText("Read the build log")).toBeNull();
    await waitFor(() => { expect(c.seen("bots.suggestion.hide")).toEqual([{ id: "forge", suggestion_id: "msg-1" }]); });
  });

  it("a suggestion Core refused to hide comes back, with a toast", async () => {
    const c = core({ panel: { suggestions: [{ id: "msg-1", kind: "message", text: "Read the build log" }] } });
    c.handle("bots.suggestion.hide", () => ({ error: { code: "unavailable", message: "Core is busy" } }));
    open("/team/forge", c);
    const p = await panel();
    fireEvent.click(await within(p).findByRole("button", { name: "Hide: Read the build log" }));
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
    expect(await within(p).findByText("Thinks with gpt-5.5")).toBeInTheDocument();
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
    const list = await within(p).findByRole("list", { name: "What Forge did" });
    expect(within(list).getByText("Run the tests").closest("li")).toHaveTextContent("Working on it");
    expect(within(list).getByText("Push to main").closest("li")).toHaveTextContent("Waiting for your OK");
    expect(within(list).getByText("Read the log").closest("li")).toHaveTextContent("Done");
    expect(within(list).getByText("Delete the cache").closest("li")).toHaveTextContent("Not allowed");
    expect(within(list).getByText("Upload the build").closest("li")).toHaveTextContent("Not sure it finished");
    expect(within(list).getAllByRole("button", { name: /^Cancel/ })).toHaveLength(2);
    fireEvent.click(within(list).getByRole("button", { name: "Cancel: Run the tests" }));
    await waitFor(() => { expect(c.seen("action.cancel")).toEqual([{ action_id: "a1" }]); });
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
    await waitFor(() => { expect(c.seen("task.create")).toEqual([{ title: "Tidy the downloads", prompt: "Tidy the downloads", owner_agent: "forge" }]); });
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
    await waitFor(() => { expect(c.seen("task.cancel")).toEqual([{ id: "w1" }]); });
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
    for (const name of ["Files", "Memory", "Skills", "Notes"]) {
      const section = await within(lib).findByRole("region", { name });
      expect(within(section).getAllByRole("button").length).toBeGreaterThan(0);
    }
    expect(within(lib).getByRole("searchbox", { name: "Search Forge's library" })).toBeInTheDocument();
  });

  it("one search filters every list, and says once when nothing matches", async () => {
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
    expect(within(notes).getByText("Groceries")).toBeInTheDocument();
    expect(within(notes).queryByText("Trip")).toBeNull();
    expect(within(memory).getByText("Likes oat milk")).toBeInTheDocument();
    expect(within(memory).queryByText("Works at night")).toBeNull();
    // A list with no hits steps aside while you search (P08 review: no stack of "Nothing matches").
    expect(within(lib).queryByRole("region", { name: "Skills" })).toBeNull();
    fireEvent.change(within(lib).getByRole("searchbox", { name: "Search Forge's library" }), { target: { value: "zzz" } });
    expect(await within(lib).findAllByText("Nothing in Forge's library matches “zzz”")).toHaveLength(1);
    fireEvent.click(within(lib).getByRole("button", { name: "Clear search" }));
    expect(within(lib).getByRole("searchbox", { name: "Search Forge's library" })).toHaveValue("");
    expect(await within(lib).findByRole("region", { name: "Skills" })).toBeInTheDocument();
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
    await waitFor(() => { expect(c.seen("workspace.write")).toEqual([{ bot: "forge", path: "hi.txt", data_b64: btoa(HELLO), base_sha: "" }]); });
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
    fireEvent.click(within(notes).getByRole("button", { name: "Add a note" }));
    fireEvent.change(within(notes).getByRole("textbox", { name: "Title" }), { target: { value: "Groceries" } });
    fireEvent.change(within(notes).getByRole("textbox", { name: "Note" }), { target: { value: "milk" } });
    fireEvent.click(within(notes).getByRole("button", { name: "Save" }));
    expect(await within(notes).findByText("Groceries")).toBeInTheDocument();
    expect(c.seen("notes.put")).toEqual([{ title: "Groceries", body: "milk" }]);
    act(() => { c.settle("notes.put", { id: "n1" }); });
  });

  it("a note Core refuses goes away again with Core's words", async () => {
    const c = core();
    c.handle("notes.put", () => ({ error: { code: "bad_request", message: "Notes cannot hold credentials." } }));
    open("/team/forge", c);
    const notes = await notesOf();
    fireEvent.click(within(notes).getByRole("button", { name: "Add a note" }));
    fireEvent.change(within(notes).getByRole("textbox", { name: "Title" }), { target: { value: "Key" } });
    fireEvent.click(within(notes).getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/Notes cannot hold credentials/)).toBeInTheDocument();
    await waitFor(() => { expect(within(notes).queryByText("Key")).toBeNull(); });
  });

  it("edit saves with the note's id", async () => {
    const { c } = open("/team/forge", core({ notes: [{ id: "n1", title: "Groceries", body: "milk", updated: 1 }] }));
    const notes = await notesOf();
    fireEvent.click(await within(notes).findByRole("button", { name: "Edit Groceries" }));
    fireEvent.change(within(notes).getByRole("textbox", { name: "Note" }), { target: { value: "milk, eggs" } });
    fireEvent.click(within(notes).getByRole("button", { name: "Save" }));
    expect(await within(notes).findByText("milk, eggs")).toBeInTheDocument();
    await waitFor(() => { expect(c.seen("notes.put")).toEqual([{ id: "n1", title: "Groceries", body: "milk, eggs" }]); });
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
    await waitFor(() => { expect(c.seen("notes.remove")).toEqual([{ id: "n1" }]); });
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
