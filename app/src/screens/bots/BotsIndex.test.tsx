/**
 * S03 Team (DESIGN §6.4): the pinned faces row, one chat row per bot with its live line, the
 * subagents nested under the bot that started them, pins that save at once (one at a time, the
 * latest intent winning) and roll back on a refusal, prefetch on a 120 ms hover, and Hire a bot.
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
  { id: "forge", name: "Forge", kind: "specialist", standing_session_id: "s_forge", face: { body: "orb", colour: "#7FB3FF", state: "working" } },
  { id: "scout", name: "Scout", kind: "specialist", standing_session_id: "s_scout", face: { body: "blob", colour: "#F2C14E", state: "approval" } },
];

const SUBS = [
  { id: "sub_1", title: "Read the logs", parent_session_id: "s_forge", running: true, live: true, state: "running" },
  { id: "sub_2", title: "Grep for errors", parent_session_id: "sub_1", running: true, live: true, state: "running" },
];

interface Opts {
  bots?: Bot[];
  pins?: string[];
  agents?: Record<string, unknown>[];
  refusePins?: boolean;
  /** `ui.prefs.set` waits for `c.settle`. */
  holdPins?: boolean;
  detail?: "simple" | "detailed";
  approvals?: Record<string, unknown>[];
}

function core(opts: Opts = {}) {
  const c = new FakeCore();
  let pins = opts.pins ?? ["forge", "exec"];
  const screens = opts.detail ? { team: opts.detail } : {};
  c.handle("ping", () => ({ pong: true }));
  c.handle("session.subscribe", (p) => ({ subscribed: p.session_ids }));
  c.handle("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
  c.handle("bots.list", () => ({ bots: opts.bots ?? BOTS }));
  c.handle("jobs.list", () => ({ jobs: [] }));
  c.handle("approval.pending", () => ({
    approvals: opts.approvals ?? [{ approval_id: "ap_1", session_id: "s_scout", question: "Open the shared drive?", created_at: 1, expires_at: Date.now() + 3_600_000 }],
  }));
  c.handle("question.list", () => ({ questions: [] }));
  c.handle("phone.calls.list", () => ({ live: [] }));
  c.handle("agents.running", () => ({ agents: opts.agents ?? SUBS }));
  c.handle("ui.prefs.get", () => ({ boot: true, detail: "simple", screens, pins, rev: 1 }));
  c.handle("ui.prefs.set", (p) => {
    if (opts.holdPins) return c.defer();
    if (opts.refusePins) return { error: { code: "unavailable", message: "Could not save" } };
    pins = p.pins as string[];
    return { boot: true, detail: "simple", screens, pins, rev: 2 };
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
const faces = (row: HTMLElement) => within(row).getAllByRole("button");
const labels = (row: HTMLElement) => faces(row).map((b) => b.getAttribute("aria-label"));
const chatList = () => screen.findByRole("list", { name: "Chats" });
const rowOf = async (name: string) => {
  const list = await chatList();
  return within(list).findByRole("listitem", { name });
};
const pinOf = async (name: string) => within(await rowOf(name)).findByRole("button", { name: `Pin ${name}` });
const rowNames = async () => {
  const list = await chatList();
  return within(list).getAllByRole("listitem", { name: /^(Cindro|Forge|Scout)$/ }).map((r) => r.getAttribute("aria-label"));
};

afterEach(() => { vi.useRealTimers(); });

describe("Team (S03): the list", () => {
  it("lists one row per bot, even when Core sends a bot twice; bots.list is read once on load", async () => {
    const c = core({ bots: [...BOTS, { ...BOTS[1], name: "Forge" }], approvals: [] });
    renderTeam(c);
    await waitFor(async () => { expect(await rowNames()).toEqual(["Cindro", "Forge", "Scout"]); });
    expect(c.seen("bots.list")).toHaveLength(1);
  });

  it("puts the bot that needs you right under the executive, marks it and says what it waits on", async () => {
    renderTeam();
    await waitFor(async () => { expect(await rowNames()).toEqual(["Cindro", "Scout", "Forge"]); });
    const scout = await rowOf("Scout");
    await waitFor(() => { expect(scout).toHaveTextContent("Open the shared drive?"); });
    expect(within(scout).getByRole("link")).toHaveAccessibleName("Scout, Open the shared drive?, Needs you");
  });

  it("draws each face in Core's real state, and the needs-you glow on the bot that waits", async () => {
    renderTeam();
    const forge = await rowOf("Forge");
    expect(forge.querySelector("svg[data-bot-id='forge']")).toHaveAttribute("data-state", "working");
    const scout = await rowOf("Scout");
    expect(scout.querySelector("svg[data-bot-id='scout']")).toHaveAttribute("data-state", "approval");
    await waitFor(() => { expect(scout.querySelector("[data-glow]")).not.toBeNull(); });
    expect(forge.querySelector("[data-glow]")).toBeNull();
  });

  it("shows a working face when the bot's chat is working, whatever bots.list said", async () => {
    const c = core({ approvals: [] });
    renderTeam(c);
    const cindro = await rowOf("Cindro");
    act(() => { c.emit("session.event", { session_id: "s_exec", seq: 1, ev: { kind: "turn_started" } }); });
    await waitFor(() => { expect(cindro.querySelector("svg[data-bot-id='exec']")).toHaveAttribute("data-state", "working"); });
  });

  it("watches every bot's chat while Team is open, so the lines are live", async () => {
    const c = core();
    renderTeam(c);
    await rowOf("Forge");
    await waitFor(() => {
      const last = c.seen("session.subscribe").at(-1) as { session_ids?: string[] } | undefined;
      expect([...(last?.session_ids ?? [])].sort()).toEqual(["s_exec", "s_forge", "s_scout"]);
    });
  });

  it("shows the bot's last reply (never the user's own words) and its time; says nothing it doesn't know", async () => {
    const c = core({ approvals: [] });
    const now = Date.now();
    c.handle("session.history", (p) => ({
      session: { id: p.session_id },
      events: p.session_id === "s_forge"
        ? [
            { seq: 1, ts: now - 3 * 3_600_000, ev: { kind: "message", role: "assistant", text: "Pushed the fix." } },
            { seq: 2, ts: now - 3 * 3_600_000 + 1000, ev: { kind: "message", role: "user", text: "thanks!" } },
          ]
        : [],
    }));
    renderTeam(c);
    const forge = await rowOf("Forge");
    await waitFor(() => { expect(forge).toHaveTextContent("Pushed the fix."); });
    expect(forge).not.toHaveTextContent("thanks!");
    expect(forge).toHaveTextContent("3 h");
    const cindro = await rowOf("Cindro");
    expect(cindro).not.toHaveTextContent("Idle");
  });

  it("opens a bot's page from its row", async () => {
    const { history } = renderTeam();
    const forge = await rowOf("Forge");
    fireEvent.click(within(forge).getByRole("link", { name: /^Forge/ }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/forge"); });
  });

  it("moves between rows with Up and Down", async () => {
    renderTeam();
    await waitFor(async () => { expect(await rowNames()).toEqual(["Cindro", "Scout", "Forge"]); });
    const links = within(await chatList()).getAllByRole("link");
    act(() => { links[0]?.focus(); });
    fireEvent.keyDown(links[0] as HTMLElement, { key: "ArrowDown" });
    expect(document.activeElement).toBe(links[1]);
    fireEvent.keyDown(links[1] as HTMLElement, { key: "ArrowUp" });
    expect(document.activeElement).toBe(links[0]);
  });

  it("while bots.list is out, waits; when Core refuses it, says so with Try again", async () => {
    const c = core();
    c.handle("bots.list", () => ({ error: { code: "unavailable", message: "team store unavailable" } }));
    renderTeam(c);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't load your team");
    c.handle("bots.list", () => ({ bots: BOTS }));
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    await rowOf("Forge");
  });

  it("offline, keeps the list it had with a quiet note and Retry, and pins can't change", async () => {
    const { c, link } = renderTeam();
    const pin = await pinOf("Forge");
    await waitFor(() => { expect(pin).toBeEnabled(); });
    c.drop();
    await waitFor(() => { expect(link.state).toBe("offline"); });
    expect(await screen.findByText(/^Offline/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(await rowOf("Forge")).toBeInTheDocument();
    expect(await pinOf("Forge")).toBeDisabled();
  });

  it("claims nothing while Core is down and nothing was ever loaded", async () => {
    const c = core();
    c.refuseKeys();
    renderTeam(c);
    await screen.findByText(/isn't reachable|isn’t reachable/);
    expect(screen.queryByRole("list", { name: "Chats" })).toBeNull();
    expect(screen.queryByRole("toolbar", { name: "Pinned bots" })).toBeNull();
  });

  it("with only the executive, offers Hire a bot in an empty state, and no pin hint", async () => {
    renderTeam(core({ bots: [BOTS[0] as Bot], pins: [], agents: [], approvals: [] }));
    const empty = await screen.findByRole("heading", { name: "Only your executive so far" });
    expect(empty.closest("section")).toHaveTextContent("Hire a bot to take on a kind of work");
    expect(screen.getAllByRole("button", { name: "Hire a bot" })).toHaveLength(1);
    expect(screen.queryByText("Pin a bot to keep its face up here.")).toBeNull();
  });

  it("with bots but no pins, shows where pins go", async () => {
    renderTeam(core({ pins: [] }));
    expect(await screen.findByText("Pin a bot to keep its face up here.")).toBeInTheDocument();
  });
});

describe("Team (S03): subagents", () => {
  it("in Detailed, nests running subagents under the bot that started them, with a ✦ count", async () => {
    renderTeam(core({ detail: "detailed" }));
    const forge = await rowOf("Forge");
    await waitFor(() => { expect(within(forge).getByText("2 helpers working")).toBeInTheDocument(); });
    const [outer, inner] = within(forge).getAllByRole("list", { name: "Subagents" });
    expect(outer).toHaveTextContent("Read the logs");
    expect(outer?.contains(inner ?? null)).toBe(true);
    expect(inner).toHaveTextContent("Grep for errors");
    expect(inner).not.toHaveTextContent("Read the logs");
  });

  it("in Simple (the default), keeps the ✦ count but hides the helper lists", async () => {
    renderTeam();
    const forge = await rowOf("Forge");
    await waitFor(() => { expect(within(forge).getByText("2 helpers working")).toBeInTheDocument(); });
    expect(within(forge).queryByRole("list", { name: "Subagents" })).toBeNull();
  });

  it("opens a subagent's own chat", async () => {
    const { history } = renderTeam(core({ detail: "detailed" }));
    const forge = await rowOf("Forge");
    fireEvent.click(await within(forge).findByRole("link", { name: /Read the logs/ }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/forge/s/sub_1"); });
  });

  it("never shows a specialist's own chat as a helper; helpers with no known bot get their own group", async () => {
    renderTeam(core({
      detail: "detailed",
      agents: [
        { id: "s_forge", title: "forge", agent: "forge", standing_bot_id: "forge", parent_session_id: "", running: true, live: true, state: "running" },
        { id: "lost", title: "Tidy the downloads", parent_session_id: "", running: true, live: true, state: "running" },
      ],
    }));
    const group = await screen.findByRole("list", { name: "Other helpers" });
    expect(group).toHaveTextContent("Tidy the downloads");
    expect(screen.queryByRole("link", { name: /^forge/ })).toBeNull();
    expect(screen.getByRole("heading", { name: "Other helpers" })).toBeInTheDocument();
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
    await waitFor(() => { expect(cindro).toHaveTextContent("1 helper working"); });
  });

  it("reads the bots again when a helper's chat belongs to no bot it knows yet", async () => {
    const c = core({ agents: [{ id: "sub_1", title: "Read", parent_session_id: "s_new", running: true }] });
    renderTeam(c);
    await rowOf("Forge");
    await waitFor(() => { expect(c.seen("bots.list").length).toBeGreaterThan(1); });
  });
});

describe("Team (S03): pins", () => {
  it("shows the pinned faces in pin order, one tab stop, no list items, each labelled", async () => {
    renderTeam();
    const row = await facesRow();
    await waitFor(() => { expect(faces(row)).toHaveLength(2); });
    expect(labels(row)).toEqual(["Open Forge", "Open Cindro"]);
    expect(row.querySelectorAll("li")).toHaveLength(0);
    expect(faces(row)[0]).toHaveAttribute("aria-keyshortcuts", "Alt+ArrowLeft Alt+ArrowRight");
    const tabbable = [...row.querySelectorAll<HTMLElement>("[tabindex]")].filter((el) => el.tabIndex >= 0);
    expect(tabbable).toEqual([faces(row)[0]]);
  });

  it("moves focus along the faces row with the arrow keys, Home and End", async () => {
    renderTeam(core({ pins: ["exec", "forge", "scout"] }));
    const row = await facesRow();
    await waitFor(() => { expect(faces(row)).toHaveLength(3); });
    const f = faces(row);
    expect(f.map((x) => x.tabIndex)).toEqual([0, -1, -1]);
    act(() => { f[0]?.focus(); });
    fireEvent.keyDown(f[0] as HTMLElement, { key: "ArrowRight" });
    expect(document.activeElement).toBe(f[1]);
    fireEvent.keyDown(f[1] as HTMLElement, { key: "End" });
    expect(document.activeElement).toBe(f[2]);
    fireEvent.keyDown(f[2] as HTMLElement, { key: "ArrowRight" });
    expect(document.activeElement).toBe(f[0]);
    fireEvent.keyDown(f[0] as HTMLElement, { key: "Home" });
    expect(document.activeElement).toBe(f[0]);
  });

  it("before Core has said what's pinned, shows no faces row or hint, and pins can't change", async () => {
    const c = core();
    c.handle("ui.prefs.get", () => c.defer());
    renderTeam(c);
    const pin = await pinOf("Scout");
    expect(pin).toBeDisabled();
    expect(screen.queryByRole("toolbar", { name: "Pinned bots" })).toBeNull();
    expect(screen.queryByText("Pin a bot to keep its face up here.")).toBeNull();
    act(() => { c.settle("ui.prefs.get", { pins: ["forge"], rev: 1 }); });
    await waitFor(() => { expect(pin).toBeEnabled(); });
    fireEvent.click(pin);
    await waitFor(() => { expect(c.seen("ui.prefs.set").at(-1)).toEqual({ pins: ["forge", "scout"] }); });
  });

  it("when Core can't say what's pinned, says so with Try again", async () => {
    const c = core();
    c.handle("ui.prefs.get", () => ({ error: { code: "unavailable", message: "busy" } }));
    renderTeam(c);
    const alert = await screen.findByText("Couldn't load your pins");
    c.handle("ui.prefs.get", () => ({ pins: ["scout"], rev: 1 }));
    fireEvent.click(within(alert.closest("[role=alert]") as HTMLElement).getByRole("button", { name: "Try again" }));
    const row = await facesRow();
    await waitFor(() => { expect(labels(row)).toEqual(["Open Scout"]); });
  });

  it("pins a bot at once, before Core answers, and saves it to ui.prefs.pins", async () => {
    const c = core({ holdPins: true });
    renderTeam(c);
    const pin = await pinOf("Scout");
    await waitFor(() => { expect(pin).toBeEnabled(); });
    fireEvent.click(pin);
    expect(pin).toHaveAttribute("aria-pressed", "true");
    const row = await facesRow();
    expect(labels(row)).toEqual(["Open Forge", "Open Cindro", "Open Scout"]);
    expect(c.seen("ui.prefs.set")).toEqual([{ pins: ["forge", "exec", "scout"] }]);
    act(() => { c.settle("ui.prefs.set", { pins: ["forge", "exec", "scout"], rev: 2 }); });
    await waitFor(() => { expect(labels(row)).toEqual(["Open Forge", "Open Cindro", "Open Scout"]); });
  });

  it("saves one change at a time; a change made meanwhile goes next and is never lost", async () => {
    const c = core({ holdPins: true, pins: ["forge"] });
    renderTeam(c);
    const scout = await pinOf("Scout");
    await waitFor(() => { expect(scout).toBeEnabled(); });
    fireEvent.click(scout);
    fireEvent.click(await pinOf("Cindro"));
    expect(c.seen("ui.prefs.set")).toEqual([{ pins: ["forge", "scout"] }]);
    const row = await facesRow();
    expect(labels(row)).toEqual(["Open Forge", "Open Scout", "Open Cindro"]);
    act(() => { c.settle("ui.prefs.set", { pins: ["forge", "scout"], rev: 2 }); });
    await waitFor(() => { expect(c.seen("ui.prefs.set")).toHaveLength(2); });
    expect(c.seen("ui.prefs.set")[1]).toEqual({ pins: ["forge", "scout", "exec"] });
    expect(labels(row)).toEqual(["Open Forge", "Open Scout", "Open Cindro"]);
    act(() => { c.settle("ui.prefs.set", { pins: ["forge", "scout", "exec"], rev: 3 }); });
    await waitFor(() => { expect(labels(row)).toEqual(["Open Forge", "Open Scout", "Open Cindro"]); });
  });

  it("rolls a refused pin back, says so by the pin with the reason, keeps focus there, and Try again redoes it", async () => {
    const c = core({ holdPins: true });
    renderTeam(c);
    const pin = await pinOf("Scout");
    await waitFor(() => { expect(pin).toBeEnabled(); });
    act(() => { pin.focus(); });
    fireEvent.click(pin);
    const row = await facesRow();
    expect(faces(row)).toHaveLength(3);
    act(() => { c.settle("ui.prefs.set", { error: { code: "unavailable", message: "Could not save" } }); });
    await waitFor(() => { expect(faces(row)).toHaveLength(2); });
    expect(pin).toHaveAttribute("aria-pressed", "false");
    const scout = await rowOf("Scout");
    const alert = within(scout).getByRole("alert");
    expect(alert).toHaveTextContent("Couldn't save your pins");
    expect(alert).toHaveTextContent("Cindro Core is restarting");
    expect(document.activeElement).toBe(pin);
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(c.seen("ui.prefs.set")).toHaveLength(2); });
    expect(c.seen("ui.prefs.set")[1]).toEqual({ pins: ["forge", "exec", "scout"] });
    await waitFor(() => { expect(document.activeElement).toBe(pin); });
    act(() => { c.settle("ui.prefs.set", { pins: ["forge", "exec", "scout"], rev: 2 }); });
    await waitFor(() => { expect(within(scout).queryByRole("alert")).toBeNull(); });
    expect(pin).toHaveAttribute("aria-pressed", "true");
  });

  it("a refusal rolls back only the pins, and every change queued behind it; Try again redoes them all", async () => {
    const c = core({ holdPins: true, pins: ["forge"] });
    renderTeam(c);
    const scout = await pinOf("Scout");
    await waitFor(() => { expect(scout).toBeEnabled(); });
    fireEvent.click(scout);
    fireEvent.click(await pinOf("Cindro"));
    act(() => { c.settle("ui.prefs.set", { error: { code: "unavailable", message: "Could not save" } }); });
    const row = await facesRow();
    await waitFor(() => { expect(labels(row)).toEqual(["Open Forge"]); });
    expect(c.seen("ui.prefs.set")).toHaveLength(1);
    fireEvent.click(within(await rowOf("Cindro")).getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(c.seen("ui.prefs.set")[1]).toEqual({ pins: ["forge", "scout", "exec"] }); });
  });

  it("reorders a pin with Alt+Arrow, saves it and says where it went; at an edge nothing is sent", async () => {
    const c = core();
    renderTeam(c);
    const row = await facesRow();
    await waitFor(() => { expect(faces(row)).toHaveLength(2); });
    const [forge] = faces(row);
    act(() => { forge?.focus(); });
    fireEvent.keyDown(forge as HTMLElement, { key: "ArrowLeft", altKey: true });
    expect(c.seen("ui.prefs.set")).toHaveLength(0);
    fireEvent.keyDown(forge as HTMLElement, { key: "ArrowRight", altKey: true });
    await waitFor(() => { expect(c.seen("ui.prefs.set").at(-1)).toEqual({ pins: ["exec", "forge"] }); });
    expect(labels(row)).toEqual(["Open Cindro", "Open Forge"]);
    expect(document.activeElement).toHaveAttribute("aria-label", "Open Forge");
    expect(screen.getByText("Forge moved to 2 of 2")).toBeInTheDocument();
  });

  it("a drag let go where it started neither opens the bot nor saves", async () => {
    const c = core();
    const { history } = renderTeam(c);
    const row = await facesRow();
    await waitFor(() => { expect(faces(row)).toHaveLength(2); });
    const [forge] = faces(row);
    const at = { pointerId: 1, pointerType: "mouse", button: 0, isPrimary: true };
    fireEvent.pointerDown(forge as HTMLElement, { ...at, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(forge as HTMLElement, { ...at, clientX: 40, clientY: 10 });
    fireEvent.pointerUp(forge as HTMLElement, { ...at, clientX: 10, clientY: 10 });
    fireEvent.click(forge as HTMLElement);
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(history.location.pathname).toBe("/team");
    expect(c.seen("ui.prefs.set")).toHaveLength(0);
    fireEvent.click(forge as HTMLElement);
    await waitFor(() => { expect(history.location.pathname).toBe("/team/forge"); });
  });

  it("stops at Core's 24 pins: the rest can't be pinned, and say why", async () => {
    const many = Array.from({ length: 25 }, (_, i) => ({ id: `b${String(i)}`, name: `Bot ${String(i).padStart(2, "0")}`, kind: "specialist", standing_session_id: `s_b${String(i)}`, face: { body: "blob", colour: "#7FB3FF", state: "idle" } }));
    renderTeam(core({ bots: [BOTS[0] as Bot, ...many], pins: many.slice(0, 24).map((b) => b.id), approvals: [], agents: [] }));
    const list = await chatList();
    const last = await within(list).findByRole("button", { name: "Pin Bot 24" });
    await waitFor(() => { expect(last).toBeDisabled(); });
    expect(last).toHaveAccessibleDescription("You can pin up to 24 bots.");
    expect(within(list).getByRole("button", { name: "Pin Bot 00" })).toBeEnabled();
  });

  it("picks up pins another device changed", async () => {
    const c = core();
    renderTeam(c);
    const row = await facesRow();
    await waitFor(() => { expect(faces(row)).toHaveLength(2); });
    c.handle("ui.prefs.get", () => ({ pins: ["scout"], rev: 3 }));
    act(() => { c.emit("ui.prefs.changed", { rev: 3 }); });
    await waitFor(() => { expect(labels(row)).toEqual(["Open Scout"]); });
  });
});

describe("Team (S03): prefetch and Hire", () => {
  it("warms the bot's panel and chat's first page after a 120 ms hover, not on a pass-over", async () => {
    const c = core();
    renderTeam(c);
    const forge = await rowOf("Forge");
    await waitFor(() => { expect(c.seen("session.history").length).toBeGreaterThan(0); });
    const link = within(forge).getByRole("link", { name: /^Forge/ });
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
    // Only ever the windowed first page S04 opens with, never the whole log.
    for (const p of c.seen("session.history")) expect(p).toEqual({ session_id: p.session_id, compact: true, limit: 60, max_field_chars: 16000 });
    expect(c.seen("session.history").map((p) => p.session_id)).toContain("s_forge");
  });

  it("warms at once on pointerdown and on keyboard focus", async () => {
    const c = core();
    renderTeam(c);
    const scout = await rowOf("Scout");
    fireEvent.pointerDown(within(scout).getByRole("link", { name: /^Scout/ }));
    await waitFor(() => { expect(c.seen("bots.panel")).toEqual([{ id: "scout" }]); });
    const forge = within(await rowOf("Forge")).getByRole("link", { name: /^Forge/ });
    act(() => { forge.focus(); });
    await waitFor(() => { expect(c.seen("bots.panel")).toEqual([{ id: "scout" }, { id: "forge" }]); });
  });

  it("Hire a bot opens Cindro's chat to propose one, once however often it's pressed, and reads the bots again", async () => {
    const c = core();
    c.handle("bots.standing", () => c.defer());
    const { history } = renderTeam(c);
    await rowOf("Forge");
    const hire = await screen.findByRole("button", { name: "Hire a bot" });
    const before = c.seen("bots.list").length;
    fireEvent.click(hire);
    fireEvent.click(hire);
    expect(c.seen("bots.standing")).toEqual([{ id: "exec" }]);
    act(() => { c.settle("bots.standing", { bot_id: "exec", session_id: "s_exec" }); });
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec/s/s_exec"); });
    expect(history.location.search).toContain("intent=hire");
    await waitFor(() => { expect(c.seen("bots.list").length).toBeGreaterThan(before); });
  });

  it("when Cindro's chat can't be opened, says so with the executive's own name", async () => {
    const c = core({ bots: [{ ...BOTS[0], name: "Ada" } as Bot, BOTS[1] as Bot] });
    c.handle("bots.standing", () => ({ error: { code: "unavailable", message: "no" } }));
    renderTeam(c);
    fireEvent.click(await screen.findByRole("button", { name: "Hire a bot" }));
    expect(await screen.findByText("Couldn't open Ada's chat. Press Hire a bot to try again.")).toBeInTheDocument();
  });
});
