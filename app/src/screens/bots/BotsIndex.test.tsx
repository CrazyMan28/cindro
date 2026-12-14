/**
 * S03 Team (DESIGN §6.4): the pinned faces row, one chat row per bot with its live line, the
 * subagents nested under the bot that started them, pins that save at once and roll back on a
 * refusal, prefetch on a 120 ms hover, and Hire a bot.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../app";
import { wait } from "../../design/motion";
import { FakeCore, FakeLink } from "../../protocol/link/FakeLink";
import { memoryStore } from "../../protocol/outbox";

type Bot = Record<string, unknown>;

const BOTS: Bot[] = [
  { id: "exec", name: "Cindro", kind: "executive", standing_session_id: "s_exec", face: { body: "blob", colour: "#E8EAED", state: "idle" } },
  { id: "forge", name: "Forge", kind: "specialist", standing_session_id: "s_forge", face: { body: "orb", colour: "#7FB3FF", state: "idle" } },
  { id: "scout", name: "Scout", kind: "specialist", standing_session_id: "s_scout", face: { body: "blob", colour: "#F2C14E", state: "idle" } },
];

function core(opts: { bots?: Bot[]; pins?: string[]; agents?: Record<string, unknown>[]; refusePins?: boolean } = {}) {
  const c = new FakeCore();
  let pins = opts.pins ?? ["forge", "exec"];
  c.handle("ping", () => ({ pong: true }));
  c.handle("session.subscribe", (p) => ({ subscribed: p.session_ids }));
  c.handle("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
  c.handle("bots.list", () => ({ bots: opts.bots ?? BOTS }));
  c.handle("jobs.list", () => ({ jobs: [] }));
  c.handle("approval.pending", () => ({
    approvals: [{ approval_id: "ap_1", session_id: "s_scout", question: "Open the shared drive?", created_at: 1, expires_at: Date.now() + 3_600_000 }],
  }));
  c.handle("question.list", () => ({ questions: [] }));
  c.handle("phone.calls.list", () => ({ live: [] }));
  c.handle("agents.running", () => ({
    agents: opts.agents ?? [
      { id: "sub_1", title: "Read the logs", parent_session_id: "s_forge", running: true, state: "running" },
      { id: "sub_2", title: "Grep for errors", parent_session_id: "sub_1", running: true, state: "running" },
    ],
  }));
  c.handle("ui.prefs.get", () => ({ boot: true, pins, rev: 1 }));
  c.handle("ui.prefs.set", (p) => {
    if (opts.refusePins) return { error: { code: "unavailable", message: "Could not save" } };
    pins = p.pins as string[];
    return { boot: true, pins, rev: 2 };
  });
  c.handle("bots.standing", (p) => ({ bot_id: p.id, session_id: "s_exec" }));
  c.handle("bots.panel", (p) => ({ bot: { id: p.id }, tasks: [] }));
  c.handle("session.history", (p) => ({ events: [], session: { id: p.session_id } }));
  c.handle("devices.overview", () => ({ devices: [] }));
  c.handle("mode.get_active", () => ({ mode: "normal" }));
  c.handle("schedule.list", () => ({ schedules: [] }));
  c.handle("checkin.list", () => ({ checkins: [] }));
  c.handle("onboarding.get", () => ({ done: true, objectives: {} }));
  return c;
}

function renderTeam(c = core()) {
  const link = new FakeLink(c, { outbox: memoryStore() });
  const history = createMemoryHistory({ initialEntries: ["/team"] });
  render(<App link={link} history={history} />);
  return { c, link, history };
}

const facesRow = () => screen.findByRole("toolbar", { name: "Pinned bots" });
const chatList = () => screen.findByRole("list", { name: "Chats" });
const rowOf = async (name: string) => {
  const list = await chatList();
  return within(list).findByRole("listitem", { name });
};

afterEach(() => { vi.useRealTimers(); });

describe("Team (S03)", () => {
  it("lists one row per bot, even when Core sends a bot twice, executive first", async () => {
    renderTeam(core({ bots: [...BOTS, { ...BOTS[1], name: "Forge" }] }));
    const list = await chatList();
    await waitFor(() => { expect(within(list).getAllByRole("listitem", { name: /^(Cindro|Forge|Scout)$/ })).toHaveLength(3); });
    expect(within(list).getAllByRole("listitem", { name: /^(Cindro|Forge|Scout)$/ }).map((r) => r.getAttribute("aria-label"))).toEqual(["Cindro", "Forge", "Scout"]);
  });

  it("marks the bot that needs you and shows what it's waiting on", async () => {
    renderTeam();
    const scout = await rowOf("Scout");
    await waitFor(() => { expect(scout).toHaveTextContent("Open the shared drive?"); });
    expect(within(scout).getByRole("img", { name: "Needs you" })).toBeInTheDocument();
  });

  it("opens a bot's page from its row", async () => {
    const { history } = renderTeam();
    const forge = await rowOf("Forge");
    fireEvent.click(within(forge).getByRole("link", { name: /Forge/ }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/forge"); });
  });

  it("nests running subagents under the bot that started them, with a ✦ count", async () => {
    renderTeam();
    const forge = await rowOf("Forge");
    await waitFor(() => { expect(within(forge).getByText("✦ 2")).toBeInTheDocument(); });
    const [outer, inner] = within(forge).getAllByRole("list", { name: "Subagents" });
    expect(outer).toHaveTextContent("Read the logs");
    expect(outer?.contains(inner ?? null)).toBe(true);
    expect(inner).toHaveTextContent("Grep for errors");
    expect(inner).not.toHaveTextContent("Read the logs");
  });

  it("checks for new subagents every few seconds while Team is open (Core sends no event for them)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const c = core({ agents: [] });
    renderTeam(c);
    await rowOf("Forge");
    await waitFor(() => { expect(c.seen("agents.running").length).toBeGreaterThan(0); });
    const before = c.seen("agents.running").length;
    c.handle("agents.running", () => ({ agents: [{ id: "sub_9", title: "New helper", parent_session_id: "s_exec", running: true }] }));
    act(() => { vi.advanceTimersByTime(wait("agentsPoll")); });
    await waitFor(() => { expect(c.seen("agents.running").length).toBeGreaterThan(before); });
    const cindro = await rowOf("Cindro");
    await waitFor(() => { expect(cindro).toHaveTextContent("New helper"); });
  });

  it("shows the pinned faces in pin order, each labelled for screen readers", async () => {
    renderTeam();
    const row = await facesRow();
    await waitFor(() => { expect(within(row).getAllByRole("button")).toHaveLength(2); });
    expect(within(row).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Open Forge", "Open Cindro"]);
  });

  it("moves focus along the faces row with the arrow keys, Home and End (one tab stop)", async () => {
    renderTeam(core({ pins: ["exec", "forge", "scout"] }));
    const row = await facesRow();
    await waitFor(() => { expect(within(row).getAllByRole("button")).toHaveLength(3); });
    const faces = within(row).getAllByRole("button");
    expect(faces.map((f) => f.tabIndex)).toEqual([0, -1, -1]);
    act(() => { faces[0]?.focus(); });
    fireEvent.keyDown(faces[0] as HTMLElement, { key: "ArrowRight" });
    expect(document.activeElement).toBe(faces[1]);
    fireEvent.keyDown(faces[1] as HTMLElement, { key: "End" });
    expect(document.activeElement).toBe(faces[2]);
    fireEvent.keyDown(faces[2] as HTMLElement, { key: "ArrowRight" });
    expect(document.activeElement).toBe(faces[0]);
    fireEvent.keyDown(faces[0] as HTMLElement, { key: "Home" });
    expect(document.activeElement).toBe(faces[0]);
    expect(within(row).getAllByRole("button").map((f) => f.tabIndex)).toEqual([0, -1, -1]);
  });

  it("pins a bot at once and saves it to ui.prefs.pins", async () => {
    const c = core();
    renderTeam(c);
    const scout = await rowOf("Scout");
    const pin = within(scout).getByRole("button", { name: "Pin Scout" });
    expect(pin).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(pin);
    const row = await facesRow();
    await waitFor(() => { expect(within(row).getAllByRole("button")).toHaveLength(3); });
    expect(c.seen("ui.prefs.set").at(-1)).toEqual({ pins: ["forge", "exec", "scout"] });
  });

  it("reorders a pin with Alt+Arrow and saves the new order", async () => {
    const c = core();
    renderTeam(c);
    const row = await facesRow();
    await waitFor(() => { expect(within(row).getAllByRole("button")).toHaveLength(2); });
    const [forge] = within(row).getAllByRole("button");
    act(() => { forge?.focus(); });
    fireEvent.keyDown(forge as HTMLElement, { key: "ArrowRight", altKey: true });
    await waitFor(() => { expect(c.seen("ui.prefs.set").at(-1)).toEqual({ pins: ["exec", "forge"] }); });
    expect(within(row).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Open Cindro", "Open Forge"]);
    expect(document.activeElement).toHaveAttribute("aria-label", "Open Forge");
  });

  it("rolls a pin back and says so when Core refuses it", async () => {
    const c = core({ refusePins: true });
    renderTeam(c);
    const scout = await rowOf("Scout");
    fireEvent.click(within(scout).getByRole("button", { name: "Pin Scout" }));
    await waitFor(() => { expect(c.seen("ui.prefs.set")).toHaveLength(1); });
    await screen.findByText("Couldn't save your pins");
    const row = await facesRow();
    await waitFor(() => { expect(within(row).getAllByRole("button")).toHaveLength(2); });
    expect(within(scout).getByRole("button", { name: "Pin Scout" })).toHaveAttribute("aria-pressed", "false");
  });

  it("picks up pins another device changed", async () => {
    const c = core();
    renderTeam(c);
    const row = await facesRow();
    await waitFor(() => { expect(within(row).getAllByRole("button")).toHaveLength(2); });
    c.handle("ui.prefs.get", () => ({ pins: ["scout"], rev: 3 }));
    act(() => { c.emit("ui.prefs.changed", { rev: 3 }); });
    await waitFor(() => { expect(within(row).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Open Scout"]); });
  });

  it("warms the bot's panel and chat after a 120 ms hover, not on a pass-over", async () => {
    const c = core();
    renderTeam(c);
    const forge = await rowOf("Forge");
    const link = within(forge).getByRole("link", { name: /Forge/ });
    vi.useFakeTimers();
    fireEvent.pointerEnter(link);
    act(() => { vi.advanceTimersByTime(60); });
    fireEvent.pointerLeave(link);
    act(() => { vi.advanceTimersByTime(200); });
    expect(c.seen("bots.panel")).toHaveLength(0);
    fireEvent.pointerEnter(link);
    act(() => { vi.advanceTimersByTime(130); });
    vi.useRealTimers();
    await waitFor(() => { expect(c.seen("bots.panel")).toEqual([{ id: "forge" }]); });
    await waitFor(() => { expect(c.seen("session.history").at(-1)).toMatchObject({ session_id: "s_forge" }); });
  });

  it("warms at once on pointerdown", async () => {
    const c = core();
    renderTeam(c);
    const scout = await rowOf("Scout");
    fireEvent.pointerDown(within(scout).getByRole("link", { name: /Scout/ }));
    await waitFor(() => { expect(c.seen("bots.panel")).toEqual([{ id: "scout" }]); });
  });

  it("Hire a bot opens Cindro's chat to propose one", async () => {
    const c = core();
    const { history } = renderTeam(c);
    fireEvent.click(await screen.findByRole("button", { name: "Hire a bot" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec/s/s_exec"); });
    expect(history.location.search).toContain("intent=hire");
    expect(c.seen("bots.standing")).toEqual([{ id: "exec" }]);
  });

  it("with only the executive, says so and offers Hire a bot", async () => {
    renderTeam(core({ bots: [BOTS[0] as Bot], pins: [], agents: [] }));
    await screen.findByText("Only your executive so far");
    expect(screen.getAllByRole("button", { name: "Hire a bot" }).length).toBeGreaterThan(0);
  });

  it("claims nothing while Core is down", async () => {
    const c = core();
    c.refuseKeys();
    renderTeam(c);
    await screen.findByText(/isn't reachable|isn’t reachable/);
    expect(screen.queryByRole("list", { name: "Chats" })).toBeNull();
    expect(screen.queryByRole("toolbar", { name: "Pinned bots" })).toBeNull();
  });
});
