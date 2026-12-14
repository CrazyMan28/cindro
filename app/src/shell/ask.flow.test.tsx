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

type Obj = Record<string, unknown>;

const BOTS: Obj[] = [
  { id: "exec", name: "Cindro", kind: "executive", standing_session_id: "s_exec", face: { body: "blob", colour: "#E8EAED", state: "idle" } },
  { id: "forge", name: "Forge", kind: "specialist", standing_session_id: "s_forge", face: { body: "orb", colour: "#7FB3FF", state: "idle" } },
];

const HIT: Obj = { session_id: "s_exec", session_title: "Cindro", seq: 0, ts: 1, score: 0.1, ev: { kind: "message", role: "user", text: "Remember the zebra plan" } };
const MEMORY: Obj = { id: "m1", text: "The zebra plan is due Friday", kind: "fact", owner: "", pinned: false, score: 0.9 };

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
  c.handle("command.list", () => ({ commands: [] }));
  c.handle("plan.status", () => ({ active: false }));
  c.handle("recovery_pin.status", () => ({ set: false, locked_until: 0, usable: true, approval_phones: [] }));
  c.handle("session.history", (p) => ({ events: [], session: { id: p.session_id, model: "m", brain: "api", state: "idle" }, last_seq: -1 }));
  c.handle("session.send", () => ({ accepted: true }));
  c.handle("ui.manifest.get", () => ({
    commands: [
      { name: "new", kind: "session", description: "start a fresh chat session" },
      { name: "home", kind: "navigate", target: "home", description: "jump to Home" },
    ],
    pages: [],
  }));
  c.handle("session.list", () => ({ sessions: [{ id: "s_exec", title: "Cindro", standing_bot_id: "exec" }, { id: "s_zebra", title: "Zebra launch", standing_bot_id: "forge" }] }));
  c.handle("skills.list", () => ({ skills: [{ name: "video", description: "Summarise a video" }] }));
  c.handle("task.list", () => ({ tasks: [] }));
  c.handle("notes.list", () => ({ notes: [{ id: "n1", title: "Zebra notes", body: "stripes", updated: 1, updated_by: "user" }], size: 1, max: 16000, version: "v" }));
  c.handle("session.search", () => ({ hits: [HIT] }));
  c.handle("memory.search", () => ({ memories: [MEMORY] }));
  return c;
}

async function open(path = "/home", c = core()) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1280 });
  window.dispatchEvent(new Event("resize"));
  const link = new FakeLink(c, { outbox: memoryStore() });
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App link={link} history={history} />);
  await screen.findByRole("main");
  act(() => { fireEvent.keyDown(window, { key: "k", ctrlKey: true }); });
  const dialog = await screen.findByRole("dialog", { name: "Ask" });
  const input = within(dialog).getByRole("combobox", { name: "Ask" });
  const type = (text: string) => { fireEvent.change(input, { target: { value: text } }); };
  return { c, link, history, dialog, input, type };
}

afterEach(() => {
  vi.restoreAllMocks();
});

const results = (dialog: HTMLElement) => within(dialog).findByRole("listbox", { name: "Results" });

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

  it("says honestly what it searches, and which source Core couldn't", async () => {
    const c = core();
    c.handle("memory.search", () => ({ error: { code: "internal", message: "index locked" } }));
    const { dialog, type } = await open("/home", c);
    type("zebra");
    expect(await within(dialog).findByText(/Couldn't search memories/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Not searched yet: inbox and files/)).toBeInTheDocument();
  });

  it("asks Core nothing for a single character", async () => {
    const { c, dialog, type } = await open();
    type("z");
    expect(await within(await results(dialog)).findByRole("option", { name: /Zebra notes/ })).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 400));
    expect(c.seen("session.search")).toHaveLength(0);
    expect(c.seen("memory.search")).toHaveLength(0);
  });

  it("moves with the arrow keys and opens the row with Enter", async () => {
    const { dialog, input, type, history } = await open();
    type("zebra launch");
    const list = await results(dialog);
    const first = await within(list).findByRole("option", { name: /Zebra launch/ });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(first).toHaveAttribute("aria-selected", "true");
    expect(input).toHaveAttribute("aria-activedescendant", first.id);
    fireEvent.keyDown(input, { key: "ArrowUp" });
    const options = within(list).getAllByRole("option");
    const last = options.at(-1);
    expect(last).toHaveAttribute("aria-selected", "true");
    expect(last).toHaveAccessibleName(/Ask Cindro/);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => { expect(history.location.pathname).toBe("/team/forge/s/s_zebra"); });
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Ask" })).toBeNull(); });
  });

  it("sends anything else to Cindro with Ask Cindro", async () => {
    const { c, dialog, input, type, history } = await open();
    type("plan my week");
    const ask = await within(await results(dialog)).findByRole("option", { name: /Ask Cindro/ });
    expect(ask).toHaveTextContent("plan my week");
    fireEvent.keyDown(input, { key: "ArrowUp" });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => { expect(c.seen("session.send")).toHaveLength(1); });
    expect(c.seen("session.send")[0]).toMatchObject({ session_id: "s_exec", text: "plan my week" });
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
  });

  it("puts a skill in Cindro's composer", async () => {
    const { dialog, type, history } = await open();
    type("video");
    fireEvent.click(await within(await results(dialog)).findByRole("option", { name: /^\/video/ }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
    expect(await within(screen.getByRole("main")).findByDisplayValue("/video")).toBeInTheDocument();
  });

  it("opens the Cindro sheet's tile for a setting", async () => {
    const { dialog, type, history } = await open();
    type("theme");
    fireEvent.click(await within(await results(dialog)).findByRole("option", { name: /You/ }));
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
    await waitFor(() => { expect(within(connected).getByRole("button", { name: /^Pair a phone/ })).toHaveFocus(); });
  });

  it("shows the keys for ?", async () => {
    const { dialog, type } = await open();
    type("?");
    const keys = await within(dialog).findByRole("table", { name: "Keys" });
    expect(within(keys).getByText("Ctrl K")).toBeInTheDocument();
    expect(within(keys).getByText(/Never stops a turn/)).toBeInTheDocument();
    expect(within(dialog).queryByRole("listbox")).toBeNull();
  });
});
