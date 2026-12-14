/**
 * S10 the Ask dialog through the real app and a FakeCore shaped like a live jarvisd (PLAN S10
 * build notes): local groups at once, chats and memories streaming in, the coverage line, arrow
 * keys and Enter, `?` for the keys, and "Ask Cindro" for anything else.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../app";
import { FakeCore, FakeLink } from "../protocol/link/FakeLink";
import { memoryStore } from "../protocol/outbox";
import { setDraft } from "../services/composer";

type Obj = Record<string, unknown>;

const BOTS: Obj[] = [
  { id: "exec", name: "Cindro", kind: "executive", standing_session_id: "s_exec", face: { body: "blob", colour: "#E8EAED", state: "idle" } },
  { id: "forge", name: "Forge", kind: "specialist", standing_session_id: "s_forge", face: { body: "orb", colour: "#7FB3FF", state: "idle" } },
];

const HIT: Obj = { session_id: "s_exec", session_title: "Cindro", seq: 0, ts: 1, score: 0.1, ev: { kind: "message", role: "user", text: "Remember the zebra plan" } };
const MEMORY: Obj = { id: "m1", text: "The zebra plan is due Friday", kind: "fact", owner: "", pinned: false, score: 0.9 };

/** What a fresh jarvisd's `ui.manifest.get` holds (PLAN S10 probe), plus one custom page. */
const MANIFEST = {
  commands: [
    { name: "new", kind: "session", description: "start a fresh chat session" },
    { name: "stop", kind: "session", description: "stop the current turn" },
    { name: "y", kind: "session", description: "approve" },
    { name: "home", kind: "navigate", target: "home", description: "jump to Home" },
    { name: "canvas", kind: "navigate", target: "canvas", description: "jump to Canvas" },
    { name: "memory", kind: "page", target: "memory", description: "open the Memory page" },
    { name: "pair", kind: "verb", description: "pair a phone" },
  ],
  pages: [
    { id: "home", title: "Home", section: "workspace" },
    { id: "mcp", title: "MCP", section: "system" },
    { id: "settings", title: "Settings", section: "system" },
    { id: "zebraboard", title: "Zebra board", kind: "table", source: "custom", section: "custom" },
  ],
};

function core() {
  const c = new FakeCore();
  c.handle("ping", () => ({ pong: true }));
  c.handle("session.subscribe", (p) => ({ subscribed: p.session_ids }));
  c.handle("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
  c.handle("bots.list", () => ({ bots: BOTS }));
  c.handle("bots.standing", (p) => ({ bot_id: p.id, session_id: `s_${String(p.id)}` }));
  c.handle("jobs.list", () => ({ jobs: [] }));
  c.handle("approval.pending", () => ({ approvals: [] }));
  c.handle("question.list", () => ({ questions: [] }));
  c.handle("agents.running", () => ({ agents: [] }));
  c.handle("ui.prefs.get", () => ({ boot: true, pins: [], rev: 1, detail: "simple" }));
  c.handle("devices.overview", () => ({ devices: [] }));
  c.handle("mode.get_active", () => ({ mode: "normal" }));
  c.handle("schedule.list", () => ({ schedules: [] }));
  c.handle("checkin.list", () => ({ checkins: [] }));
  c.handle("onboarding.get", () => ({ done: true, objectives: {} }));
  c.handle("command.list", () => ({ commands: [{ name: "standup", description: "Write the stand-up" }] }));
  c.handle("plan.status", () => ({ active: false }));
  c.handle("recovery_pin.status", () => ({ set: false, locked_until: 0, usable: true, approval_phones: [] }));
  c.handle("session.history", (p) => ({ events: [], session: { id: p.session_id, model: "m", brain: "api", state: "idle" }, last_seq: -1 }));
  c.handle("session.send", () => ({ accepted: true }));
  c.handle("ui.manifest.get", () => MANIFEST);
  c.handle("session.list", () => ({
    sessions: [
      { id: "s_exec", title: "Cindro", standing_bot_id: "exec", updated: 20 },
      { id: "s_zebra", title: "Zebra launch", standing_bot_id: "forge", updated: 30 },
      { id: "s_task", title: "Task: Zebra cleanup", standing_bot_id: "", updated: 40 },
    ],
  }));
  c.handle("skills.list", () => ({ skills: [{ name: "video", description: "Summarise a video" }] }));
  c.handle("task.list", () => ({ tasks: [{ id: "t1", title: "Zebra cleanup", status: "running", owner_agent: "", session_id: "s_task" }] }));
  c.handle("notes.list", () => ({ notes: [{ id: "n1", title: "Zebra notes", body: "stripes", updated: 1, updated_by: "user" }], size: 1, max: 16000, version: "v" }));
  c.handle("session.search", () => ({ hits: [HIT] }));
  c.handle("memory.search", () => ({ memories: [MEMORY] }));
  return c;
}

function setWidth(w: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: w });
  window.dispatchEvent(new Event("resize"));
}

async function open(path = "/home", c = core(), width = 1280) {
  setWidth(width);
  const link = new FakeLink(c, { outbox: memoryStore() });
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App link={link} history={history} />);
  await screen.findByRole("main");
  if (!path.includes("ask=")) act(() => { fireEvent.keyDown(window, { key: "k", ctrlKey: true }); });
  const dialog = await screen.findByRole("dialog", { name: "Ask" });
  const input = within(dialog).getByRole("combobox", { name: "Ask" });
  const type = (text: string) => { fireEvent.change(input, { target: { value: text } }); };
  return { c, link, history, dialog, input, type };
}

afterEach(() => {
  vi.restoreAllMocks();
  setWidth(1024);
  // Drafts live in memory for the app's life: one test's draft must not reach the next.
  setDraft("s_exec", "");
});

const results = (dialog: HTMLElement) => within(dialog).findByRole("listbox", { name: "Results" });
const selected = (dialog: HTMLElement) => within(dialog).getAllByRole("option").filter((o) => o.getAttribute("aria-selected") === "true");

describe("the Ask dialog (S10)", () => {
  it("shows local groups at once and streams chats and memories in when Core answers", async () => {
    const c = core();
    c.handle("session.search", () => c.defer());
    c.handle("memory.search", () => c.defer());
    const { dialog, type } = await open("/home", c);
    type("zebra");
    const list = await results(dialog);
    expect(await within(list).findByRole("option", { name: /Zebra notes/ })).toBeInTheDocument();
    expect(within(within(list).getByRole("group", { name: "Chats" })).getByRole("option", { name: /Zebra launch/ })).toBeInTheDocument();
    expect(within(list).queryByRole("group", { name: "Memories" })).toBeNull();
    await waitFor(() => { expect(c.seen("session.search")).toHaveLength(1); });
    expect(c.seen("session.search")[0]).toMatchObject({ q: "zebra" });
    act(() => {
      c.settle("session.search", { hits: [HIT] });
      c.settle("memory.search", { memories: [MEMORY] });
    });
    const memories = await within(list).findByRole("group", { name: "Memories" });
    expect(within(memories).getByRole("option", { name: /The zebra plan is due Friday/ })).toBeInTheDocument();
    expect(within(within(list).getByRole("group", { name: "Chats" })).getByRole("option", { name: /Remember the zebra plan/ })).toBeInTheDocument();
  });

  it("shows local rows in the same render as the keystroke, before Core is asked (DoD: 150 ms)", async () => {
    const { c, dialog, type } = await open();
    type("zeb");
    await within(await results(dialog)).findByRole("option", { name: /Zebra notes/ });
    await waitFor(() => { expect(c.seen("session.search")).toHaveLength(1); });
    type("zebra no");
    // No await: the rows are there as soon as the change is.
    expect(within(dialog).getByRole("option", { name: /Zebra notes/ })).toBeInTheDocument();
    expect(c.seen("session.search").map((p) => p.q)).not.toContain("zebra no");
  });

  it("never lists Task runs as Chats: the Tasks group has them", async () => {
    const { dialog, type } = await open();
    type("zebra");
    const list = await results(dialog);
    await within(list).findByRole("group", { name: "Tasks" });
    expect(within(within(list).getByRole("group", { name: "Chats" })).queryByRole("option", { name: /Task:/ })).toBeNull();
  });

  it("says honestly what it searched, and which source Core couldn't", async () => {
    const c = core();
    c.handle("memory.search", () => ({ error: { code: "internal", message: "index locked" } }));
    const { dialog, type } = await open("/home", c);
    type("zebra");
    expect(await within(dialog).findByText(/Couldn't search memories/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Inbox and files aren't searchable yet/)).toBeInTheDocument();
  });

  it("drops a local source that failed from the coverage line", async () => {
    const c = core();
    c.handle("skills.list", () => ({ error: { code: "internal", message: "no skills dir" } }));
    const { dialog, type } = await open("/home", c);
    type("zebra");
    expect(await within(dialog).findByText(/Couldn't search skills/)).toBeInTheDocument();
  });

  it("asks Core nothing for a single character, and says so", async () => {
    const { c, dialog, type } = await open();
    type("z");
    expect(await within(await results(dialog)).findByRole("option", { name: /Zebra notes/ })).toBeInTheDocument();
    expect(within(dialog).getByText(/Chats and memories weren't searched: type two letters/)).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 400));
    expect(c.seen("session.search")).toHaveLength(0);
    expect(c.seen("memory.search")).toHaveLength(0);
  });

  it("says chats and memories weren't searched while offline", async () => {
    const { c, dialog, type } = await open();
    type("zeb");
    await within(await results(dialog)).findByRole("option", { name: /Zebra notes/ });
    act(() => {
      c.refuseKeys();
      c.drop();
    });
    type("zebra");
    expect(await within(dialog).findByText(/Offline: chats and memories weren't searched/)).toBeInTheDocument();
  });

  it("lists Core's custom pages only, never its built-in page set", async () => {
    const { dialog, type } = await open();
    type("home");
    const pages = await within(await results(dialog)).findByRole("group", { name: "Pages" });
    expect(within(pages).getAllByRole("option").map((o) => o.textContent)).toEqual(["Home"]);
    type("mcp");
    await waitFor(() => { expect(within(dialog).queryByRole("group", { name: "Pages" })).toBeNull(); });
    type("zebra board");
    expect(await within(dialog).findByRole("option", { name: /Zebra board/ })).toBeInTheDocument();
  });

  it("lists only the commands the app runs, and the custom ones", async () => {
    const { dialog, type } = await open();
    type("stand");
    expect(await within(await within(await results(dialog)).findByRole("group", { name: "Commands" })).findByRole("option", { name: /\/standup/ })).toBeInTheDocument();
    for (const q of ["new", "canvas", "pair"]) {
      type(q);
      await waitFor(() => { expect(within(dialog).queryByRole("group", { name: "Commands" }), q).toBeNull(); });
    }
  });

  it("highlights the first row, and Enter opens it", async () => {
    const { dialog, input, type, history } = await open();
    type("forge");
    const forge = await within(await results(dialog)).findByRole("option", { name: /Forge/ });
    await waitFor(() => { expect(forge).toHaveAttribute("aria-selected", "true"); });
    expect(input).toHaveAttribute("aria-activedescendant", forge.id);
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => { expect(history.location.pathname).toBe("/team/forge"); });
  });

  it("keeps the highlight on its row while later groups stream in above it", async () => {
    const c = core();
    c.handle("memory.search", () => c.defer());
    c.handle("session.search", () => ({ hits: [] }));
    const { dialog, input, type, history } = await open("/home", c);
    type("video");
    const video = await within(await results(dialog)).findByRole("option", { name: /^\/video/ });
    await waitFor(() => { expect(video).toHaveAttribute("aria-selected", "true"); });
    await waitFor(() => { expect(c.seen("memory.search")).toHaveLength(1); });
    act(() => { c.settle("memory.search", { memories: [{ id: "m9", text: "Watch the video on Friday", owner: "" }] }); });
    await within(dialog).findByRole("group", { name: "Memories" });
    expect(selected(dialog).map((o) => o.id)).toEqual([video.id]);
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
    expect(await within(screen.getByRole("main")).findByDisplayValue("/video")).toBeInTheDocument();
  });

  it("moves with the arrow keys, wrapping, and opens the row with Enter", async () => {
    const { dialog, input, type, history } = await open();
    type("zebra launch");
    const list = await results(dialog);
    const first = await within(list).findByRole("option", { name: /Zebra launch/ });
    await waitFor(() => { expect(first).toHaveAttribute("aria-selected", "true"); });
    fireEvent.keyDown(input, { key: "ArrowUp" });
    const last = within(list).getAllByRole("option").at(-1);
    expect(last).toHaveAttribute("aria-selected", "true");
    expect(last).toHaveAccessibleName(/Ask Cindro/);
    expect(input).toHaveAttribute("aria-activedescendant", last?.id);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(first).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => { expect(history.location.pathname).toBe("/team/forge/s/s_zebra"); });
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Ask" })).toBeNull(); });
  });

  it("leaves Enter and the arrows to an IME while it composes", async () => {
    const { dialog, input, type, history } = await open();
    type("forge");
    const forge = await within(await results(dialog)).findByRole("option", { name: /Forge/ });
    await waitFor(() => { expect(forge).toHaveAttribute("aria-selected", "true"); });
    // WebKitGTK and Android send the committing Enter as keyCode 229 with isComposing false.
    fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
    fireEvent.keyDown(input, { key: "ArrowDown", isComposing: true });
    expect(forge).toHaveAttribute("aria-selected", "true");
    await new Promise((r) => setTimeout(r, 50));
    expect(history.location.pathname).toBe("/home");
    expect(screen.getByRole("dialog", { name: "Ask" })).toBeInTheDocument();
  });

  it("sends anything else to Cindro through the outbox, so Cindro's chat shows it on its way", async () => {
    const c = core();
    c.handle("session.send", () => c.defer());
    const { dialog, input, type, history } = await open("/home", c);
    type("plan my week");
    const ask = await within(await results(dialog)).findByRole("option", { name: /Ask Cindro/ });
    expect(ask).toHaveTextContent("plan my week");
    fireEvent.keyDown(input, { key: "ArrowUp" });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => { expect(c.seen("session.send")).toHaveLength(1); });
    expect(c.seen("session.send")[0]).toMatchObject({ session_id: "s_exec", text: "plan my week", client_message_id: expect.any(String) as unknown });
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
    expect(await within(screen.getByRole("main")).findByText("plan my week")).toBeInTheDocument();
  });

  it("keeps the words and Ask open when Cindro's chat isn't known yet", async () => {
    const c = core();
    c.handle("bots.standing", () => c.defer());
    const { dialog, input, type, history } = await open("/home", c);
    type("plan my week");
    await within(await results(dialog)).findByRole("option", { name: /Ask Cindro/ });
    fireEvent.keyDown(input, { key: "ArrowUp" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(await screen.findByText(/Cindro's chat isn't ready yet/)).toBeInTheDocument();
    expect(c.seen("session.send")).toHaveLength(0);
    expect(history.location.pathname).toBe("/home");
    expect(screen.getByRole("dialog", { name: "Ask" })).toBeInTheDocument();
    expect(input).toHaveValue("plan my week");
  });

  it("puts a /word asked of Cindro in the composer instead of sending it as text", async () => {
    const { c, dialog, input, type } = await open();
    type("/video the zebra talk");
    await within(await results(dialog)).findByRole("option", { name: /Ask Cindro/ });
    fireEvent.keyDown(input, { key: "ArrowUp" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(await within(screen.getByRole("main")).findByDisplayValue("/video the zebra talk")).toBeInTheDocument();
    expect(c.seen("session.send")).toHaveLength(0);
  });

  it("puts a skill in Cindro's composer, keeps what was half written there, and focuses it", async () => {
    setDraft("s_exec", "half written");
    const { dialog, type, history } = await open();
    type("video");
    fireEvent.click(await within(await results(dialog)).findByRole("option", { name: /^\/video/ }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
    const field = await within(screen.getByRole("main")).findByDisplayValue("/video half written");
    await waitFor(() => { expect(field).toHaveFocus(); });
  });

  it("opens the Cindro sheet's tile for a setting", async () => {
    const { dialog, type, history } = await open();
    type("theme");
    // The You tile; P01's Look row (its words take "theme") is a second hit.
    fireEvent.click(await within(await results(dialog)).findByRole("option", { name: /^You/ }));
    await waitFor(() => { expect(history.location.search).toContain("sheet=you"); });
    expect(await screen.findByRole("dialog", { name: "Cindro" })).toBeInTheDocument();
  });

  // S12 review (plan M8): Ctrl+K reaches a Settings row, not just its tile.
  it("finds a Settings row and opens its tile with the row focused", async () => {
    const { dialog, type, history } = await open();
    type("pair a");
    fireEvent.click(await within(await results(dialog)).findByRole("option", { name: /^Pair a phone/ }));
    await waitFor(() => { expect(history.location.search).toContain("sheet=connected"); });
    const sheet = await screen.findByRole("dialog", { name: "Cindro" });
    const connected = await within(sheet).findByRole("region", { name: "Connected" });
    // Pair a phone lives in Devices since P04: its section takes focus, open, with Add a phone.
    const devices = within(connected).getByRole("region", { name: "Devices" });
    await waitFor(() => { expect(devices).toHaveFocus(); });
    expect(await within(devices).findByRole("button", { name: "Add a phone" })).toBeInTheDocument();
  });

  it("opens a memory in its bot's Library", async () => {
    const { dialog, type, history } = await open();
    type("zebra");
    fireEvent.click(await within(await results(dialog)).findByRole("option", { name: /The zebra plan is due Friday/ }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
    const p = await screen.findByRole("region", { name: "Cindro's panel" });
    await waitFor(() => { expect(within(p).getByRole("tab", { name: "Library" })).toHaveAttribute("aria-selected", "true"); });
  });

  it("Back after a pick returns to where Ask was opened, and doesn't reopen it", async () => {
    const { dialog, type, history } = await open("/home");
    type("forge");
    fireEvent.click(await within(await results(dialog)).findByRole("option", { name: /Forge/ }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/forge"); });
    expect(screen.getByRole("button", { name: /Ask/ })).not.toHaveFocus();
    act(() => { history.back(); });
    await waitFor(() => { expect(history.location.pathname).toBe("/home"); });
    expect(history.location.search).not.toContain("ask");
    expect(screen.queryByRole("dialog", { name: "Ask" })).toBeNull();
  });

  it("Back after a pick doesn't reopen Ask that came with the URL", async () => {
    const { dialog, history } = await open("/home?ask=forge");
    fireEvent.click(await within(await results(dialog)).findByRole("option", { name: /Forge/ }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/forge"); });
    act(() => { history.back(); });
    await waitFor(() => { expect(history.location.pathname).toBe("/home"); });
    expect(history.location.search).not.toContain("ask");
    expect(screen.queryByRole("dialog", { name: "Ask" })).toBeNull();
  });

  it("searches again after Core says memories changed, and on the next open", async () => {
    const { c, dialog, type } = await open();
    type("zebra");
    await within(await results(dialog)).findByRole("group", { name: "Memories" });
    const before = c.seen("memory.search").length;
    act(() => { c.emit("memory.changed", {}); });
    await waitFor(() => { expect(c.seen("memory.search").length).toBeGreaterThan(before); });
    const after = c.seen("memory.search").length;
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Ask" })).toBeNull(); });
    act(() => { fireEvent.keyDown(window, { key: "k", ctrlKey: true }); });
    const again = await screen.findByRole("dialog", { name: "Ask" });
    fireEvent.change(within(again).getByRole("combobox", { name: "Ask" }), { target: { value: "zebra" } });
    await waitFor(() => { expect(c.seen("memory.search").length).toBeGreaterThan(after); });
  });

  it("reads the chat list again when a bot or a chat is new", async () => {
    const { c } = await open();
    await waitFor(() => { expect(c.seen("session.list").length).toBeGreaterThan(0); });
    const before = c.seen("session.list").length;
    act(() => { c.emit("bots.changed", {}); });
    await waitFor(() => { expect(c.seen("session.list").length).toBeGreaterThan(before); });
    const after = c.seen("session.list").length;
    act(() => { c.emit("session.opened", { session_id: "s_new", title: "New" }); });
    await waitFor(() => { expect(c.seen("session.list").length).toBeGreaterThan(after); });
  });

  it("shows recent chats and the places to go before you type, with the hint", async () => {
    const { dialog } = await open();
    const goTo = await within(await results(dialog)).findByRole("group", { name: "Go to" });
    expect(within(goTo).getAllByRole("option").map((o) => o.textContent)).toEqual(["Home", "Team", "Inbox"]);
    const recent = await within(dialog).findByRole("group", { name: "Recent" });
    expect(within(recent).getAllByRole("option").map((o) => o.textContent)).toEqual(["Zebra launch", "Cindro"]);
    expect(within(dialog).getByText(/\? for keys/)).toBeInTheDocument();
  });

  it("marks each row with its kind, and a bot with its face", async () => {
    const { dialog, type } = await open();
    type("forge");
    const forge = await within(await results(dialog)).findByRole("option", { name: /Forge/ });
    expect(forge).toHaveAttribute("data-kind", "bot");
    expect(forge.querySelector("svg")).not.toBeNull();
    type("zebra notes");
    expect(await within(dialog).findByRole("option", { name: /Zebra notes/ })).toHaveAttribute("data-kind", "note");
  });

  it("shows the keys for ?, and no hidden row answers Enter", async () => {
    const c = core();
    c.handle("notes.list", () => ({ notes: [{ id: "n1", title: "Milk?", body: "", updated: 1, updated_by: "user" }], size: 1, max: 16000, version: "v" }));
    const { dialog, input, type, history } = await open("/home", c);
    type("?");
    const keys = await within(dialog).findByRole("region", { name: "Keys" });
    expect(within(keys).getByText(/Never stops a turn/)).toBeInTheDocument();
    expect(within(dialog).queryByRole("listbox")).toBeNull();
    expect(input).toHaveAttribute("aria-expanded", "false");
    expect(input).not.toHaveAttribute("aria-activedescendant");
    fireEvent.keyDown(input, { key: "Enter" });
    await new Promise((r) => setTimeout(r, 50));
    expect(history.location.pathname).toBe("/home");
  });

  it("lists only keys the app has, as keycaps", async () => {
    const { dialog, type } = await open();
    type("?");
    const keys = await within(dialog).findByRole("region", { name: "Keys" });
    const caps = [...keys.querySelectorAll("dt")].map((d) => [...d.querySelectorAll("kbd")].map((k) => k.textContent).join(" "));
    // S07 built ] (fold the side), so it is listed since the merge.
    expect(caps).toEqual(["Ctrl K", "G H", "G T", "G I", "]", "Esc", "/", "Tab", "Ctrl .", "↑ ↓", "↵", "?"]);
    for (const gone of ["Ctrl N", "Ctrl 1", "Ctrl Shift"]) expect(keys).not.toHaveTextContent(gone);
  });

  it("shows no Ctrl keys on a phone", async () => {
    const { dialog, type } = await open("/home", core(), 412);
    type("?");
    const keys = await within(dialog).findByRole("region", { name: "Keys" });
    expect(keys).not.toHaveTextContent("Ctrl");
    expect(within(keys).getByText(/slash menu/)).toBeInTheDocument();
  });
});
