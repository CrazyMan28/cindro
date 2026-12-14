/**
 * S02 Home (BRIEF §3, FEATURES P.home-dashboard): Needs you lists what waits, Happening now the
 * live work, Coming up the next routines with countdowns, and the setup tray says what's left.
 * No sample data: with Core down only the alert and the last known times (labelled) show.
 */
import { dehydrate, QueryClient } from "@tanstack/react-query";
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../app";
import { ms, wait } from "../../design/motion";
import { FakeCore, FakeLink } from "../../protocol/link/FakeLink";
import { memoryStore } from "../../protocol/outbox";

const HOUR = 3_600_000;

function core(opts: { objectives?: Record<string, string>; done?: boolean; proposals?: unknown[]; auth?: Record<string, unknown> } = {}) {
  const c = new FakeCore();
  const now = Date.now();
  c.handle("ping", () => ({ pong: true }));
  c.handle("session.subscribe", (p) => ({ subscribed: p.session_ids }));
  c.handle("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
  c.handle("bots.list", () => ({
    bots: [
      { id: "exec", name: "Cindro", standing_session_id: "s_exec" },
      { id: "forge", name: "Forge", standing_session_id: "s_forge" },
    ],
  }));
  c.handle("jobs.list", () => ({
    jobs: [{ id: "j1", session_id: "s_forge", title: "Fix the login page", state: "running", status: "Running the tests", active: true, started: now - 6 * 60_000 }],
  }));
  c.handle("approval.pending", () => ({
    approvals: [{ approval_id: "ap_1", session_id: "s_exec", question: "Send the invoice to Dana?", created_at: now, expires_at: now + HOUR }],
  }));
  c.handle("question.list", () => ({ questions: [{ question_id: "q_1", session_id: "s_forge", question: "Which branch?", options: ["main", "dev"] }] }));
  c.handle("phone.calls.list", () => ({ live: [] }));
  // For a person, schedule.list returns every row checkin.list would (Core's briefing, recap and prep too).
  c.handle("schedule.list", () => ({
    schedules: [
      { id: "sched_1", name: "Morning check", kind: "job", bot_id: "exec", enabled: true, next_run: now + 2 * HOUR + 30_000 },
      { id: "sched_b", name: "Morning briefing", kind: "briefing", bot_id: "exec", enabled: true, next_run: now + 20 * 60_000 },
    ],
  }));
  c.handle("onboarding.get", () => ({
    done: opts.done ?? false,
    objectives: opts.objectives ?? { identity: "addressed", devices: "open", goals: "open", memory: "open" },
  }));
  c.handle("devices.overview", () => ({ devices: [{ id: "d1", name: "Pixel", kind: "phone", online: true }] }));
  // Home's summary (ControlServerUi home.summary): the faces, the latest briefing, suggestions.
  c.handle("home.summary", () => ({
    executive: { name: "Cindro", face: { body: "blob", colour: "#E07A5F", state: "idle" } },
    team: [{ id: "forge", name: "Forge", face: { body: "pebble", colour: "#6E8BD9", state: "working" } }],
    briefing: { id: 7, kind: "morning", title: "Your morning brief", text: "Three things today.", created: now - 30 * 60_000 },
    proposals: opts.proposals ?? [],
    mode: { mode: "normal" },
  }));
  c.handle("auth.health", () => opts.auth ?? {});
  c.handle("mode.get_active", () => ({ mode: "normal", source: "default" }));
  return c;
}

function setWidth(w: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: w });
  window.dispatchEvent(new Event("resize"));
}

function renderApp(path = "/home", c = core(), width = 1280) {
  setWidth(width);
  const link = new FakeLink(c, { outbox: memoryStore() });
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App link={link} history={history} />);
  return { c, link, history };
}

const main = () => screen.getByRole("main");
const region = async (name: string) => within(await screen.findByRole("main")).findByRole("region", { name });

afterEach(() => { setWidth(1024); });

describe("Home", () => {
  it("shows the three parts in order, each one stagger step later", async () => {
    renderApp();
    await region("Coming up");
    await region("Briefing");
    const regions = within(main()).getAllByRole("region");
    // The briefing card follows the three parts; it has no place in their order.
    expect(regions.map((p) => p.getAttribute("aria-label"))).toEqual(["Needs you", "Happening now", "Coming up", "Briefing"]);
    const parts = regions.filter((p) => p.dataset.order !== undefined);
    expect(parts.map((p) => p.getAttribute("aria-label"))).toEqual(["Needs you", "Happening now", "Coming up"]);
    expect(parts.map((p) => p.dataset.order)).toEqual(["0", "1", "2"]);
  });

  it("lists each thing that needs you, oldest first, and opens its chat", async () => {
    const { history } = renderApp();
    const needs = await region("Needs you");
    await waitFor(() => { expect(needs).toHaveTextContent("Send the invoice to Dana?"); });
    expect(needs).toHaveTextContent("Which branch?");
    expect(needs).toHaveTextContent("2 things need you");
    fireEvent.click(within(needs).getByRole("button", { name: /Send the invoice to Dana\?/ }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec/s/s_exec"); });
  });

  it("opens an ask with no chat (session_id \"\") in the executive's chat, not the inbox", async () => {
    const c = core();
    c.handle("bots.list", () => ({ bots: [{ id: "exec", name: "Cindro", kind: "executive", standing_session_id: "s_exec" }, { id: "forge", name: "Forge", standing_session_id: "s_forge" }] }));
    c.handle("approval.pending", () => ({ approvals: [{ approval_id: "ap_9", session_id: "", question: "Let Cindro work on its own?", created_at: 1, expires_at: Date.now() + HOUR }] }));
    const { history } = renderApp("/home", c);
    const needs = await region("Needs you");
    fireEvent.click(await within(needs).findByRole("button", { name: /Let Cindro work on its own\?/ }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
  });

  it("lists the live work with its status", async () => {
    renderApp();
    const now = await region("Happening now");
    await waitFor(() => { expect(now).toHaveTextContent("Fix the login page"); });
    expect(now).toHaveTextContent("Running the tests");
  });

  it("counts down to what's coming up, soonest first", async () => {
    renderApp();
    const next = await region("Coming up");
    await waitFor(() => { expect(next).toHaveTextContent("Morning briefing"); });
    const rows = within(next).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Morning briefing");
    expect(rows[0]).toHaveTextContent("in 20 min");
    expect(rows[1]).toHaveTextContent("Morning check");
    expect(rows[1]).toHaveTextContent("in 2 h");
  });

  it("says how much setup is left and opens it", async () => {
    const { history } = renderApp();
    const tray = await within(await screen.findByRole("main")).findByRole("button", { name: "Finish setting up · 3 left" });
    fireEvent.click(tray);
    await waitFor(() => { expect(history.location.pathname).toBe("/setup"); });
  });

  it("hides the setup tray once nothing is left", async () => {
    renderApp("/home", core({ objectives: { identity: "addressed" } }));
    await region("Coming up");
    await waitFor(() => { expect(within(main()).getByText("Morning check")).toBeInTheDocument(); });
    expect(within(main()).queryByRole("button", { name: /Finish setting up/ })).toBeNull();
  });

  it("offline, keeps the alert and shows the last known times, labelled with their age", async () => {
    const { c, link } = renderApp();
    const next = await region("Coming up");
    await waitFor(() => { expect(next).toHaveTextContent("Morning check"); });
    c.drop();
    await waitFor(() => { expect(link.state).toBe("offline"); });
    expect(await within(main()).findByRole("alert")).toHaveTextContent("cindro-core isn't reachable");
    expect(within(main()).queryByRole("region", { name: "Needs you" })).toBeNull();
    const stale = await region("Coming up");
    expect(stale).toHaveTextContent("Morning check");
    expect(stale).toHaveTextContent("Updated just now");
  });
});

/** Fake time that still moves on its own (the app's own timers and Testing Library's polling need it). */
function fakeTime(at: number) {
  vi.useFakeTimers({ now: at, shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
}
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const T0 = Date.UTC(2026, 11, 14, 8, 0, 0);

describe("Home stays true while connected (S02 review)", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("reads Coming up from schedule.list alone (it already holds every check-in row)", async () => {
    const { c } = renderApp();
    const next = await region("Coming up");
    await waitFor(() => { expect(next).toHaveTextContent("Morning briefing"); });
    expect(c.seen("checkin.list")).toHaveLength(0);
  });

  it("refetches Coming up once the soonest run has passed, and shows its next run", async () => {
    fakeTime(T0);
    const c = core();
    let calls = 0;
    c.handle("schedule.list", () => {
      calls++;
      const next = calls === 1 ? T0 + 2 * 60_000 : T0 + 24 * HOUR;
      return { schedules: [{ id: "r1", name: calls === 1 ? "Water the plants" : "Water the plants again", kind: "job", bot_id: "exec", enabled: true, next_run: next }] };
    });
    renderApp("/home", c);
    const next = await region("Coming up");
    await waitFor(() => { expect(next).toHaveTextContent("Water the plants"); });
    await advance(3 * 60_000);
    await waitFor(() => { expect(next).toHaveTextContent("Water the plants again"); });
  });

  it("refetches Coming up every few minutes, since Core sends no event when routines change", async () => {
    fakeTime(T0);
    const c = core();
    renderApp("/home", c);
    const next = await region("Coming up");
    await waitFor(() => { expect(next).toHaveTextContent("Morning check"); });
    const before = c.seen("schedule.list").length;
    await advance(wait("schedulesRefetch") + 1000);
    expect(c.seen("schedule.list").length).toBeGreaterThan(before);
  });

  it("drops an approval the moment it runs out, not at the next minute", async () => {
    fakeTime(T0);
    const c = core();
    c.handle("approval.pending", () => ({
      approvals: [{ approval_id: "ap_1", session_id: "s_exec", question: "Send the invoice to Dana?", created_at: T0, expires_at: T0 + 10_000 }],
    }));
    renderApp("/home", c);
    const needs = await region("Needs you");
    await waitFor(() => { expect(needs).toHaveTextContent("Send the invoice to Dana?"); });
    await advance(11_000);
    expect(within(main()).getByRole("region", { name: "Needs you" })).not.toHaveTextContent("Send the invoice to Dana?");
  });

  it("asks for setup progress, but once setup is done it doesn't ask again on a reconnect", async () => {
    const c = core({ done: true, objectives: {} });
    const { link } = renderApp("/home", c);
    await region("Coming up");
    await waitFor(() => { expect(c.seen("onboarding.get")).toHaveLength(1); });
    c.drop();
    await waitFor(() => { expect(link.state).toBe("offline"); });
    await act(async () => { await link.retryNow(); });
    await waitFor(() => { expect(c.seen("schedule.list").length).toBeGreaterThan(1); });
    expect(c.seen("onboarding.get")).toHaveLength(1);
  });
});

describe("Home claims nothing Core hasn't said (X9, S02 review)", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("says nothing about Coming up before Core answers", async () => {
    const c = core();
    c.handle("schedule.list", () => c.defer());
    renderApp("/home", c);
    const next = await region("Coming up");
    await waitFor(() => { expect(c.seen("schedule.list")).toHaveLength(1); });
    expect(next).not.toHaveTextContent("Routines, reminders and briefings show here.");
    act(() => { c.settle("schedule.list", { schedules: [] }); });
    await waitFor(() => { expect(next).toHaveTextContent("Routines, reminders and briefings show here."); });
  });

  it("says when Coming up couldn't be read, with Retry", async () => {
    const c = core();
    let fail = true;
    c.handle("schedule.list", () => (fail ? { error: { code: "internal", message: "boom" } } : { schedules: [] }));
    renderApp("/home", c);
    const next = await region("Coming up");
    const alert = await within(next).findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't read what's coming up");
    expect(next).not.toHaveTextContent("Routines, reminders and briefings show here.");
    fail = false;
    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    await waitFor(() => { expect(next).toHaveTextContent("Routines, reminders and briefings show here."); });
  });

  it("offline, says how old the last known times are as the minutes pass", async () => {
    // Half past the minute, so the minute ticks fall between whole minutes of age.
    fakeTime(T0 + 30_000);
    const { c, link } = renderApp();
    const next = await region("Coming up");
    await waitFor(() => { expect(next).toHaveTextContent("Morning check"); });
    c.refuseKeys();
    c.drop();
    await waitFor(() => { expect(link.state).not.toBe("connected"); });
    // The line moves on the minute: at 8:04 the answer heard at 8:00:30 is 3 min old.
    await advance(3 * 60_000 + 30_000);
    expect(await region("Coming up")).toHaveTextContent("Updated 3 min ago");
  });

  it("starting offline, shows the saved Coming up with its age", async () => {
    const now = Date.now();
    const saved = new QueryClient();
    saved.setQueryData(
      ["proactive", "schedules"],
      { schedules: [{ id: "r1", name: "Water the plants", kind: "job", bot_id: "exec", enabled: true, next_run: now + 2 * HOUR }] },
      { updatedAt: now - 5 * 60_000 },
    );
    localStorage.setItem("cindro.query", JSON.stringify({ v: 1, savedAt: now - 5 * 60_000, state: dehydrate(saved) }));
    const c = core();
    c.refuseKeys();
    renderApp("/home", c);
    expect(await within(await screen.findByRole("main")).findByRole("alert")).toHaveTextContent("cindro-core isn't reachable");
    const next = await region("Coming up");
    expect(next).toHaveTextContent("Water the plants");
    expect(next).toHaveTextContent("Updated 5 min ago");
  });

  it("with no link, shows only the alert: no Coming up, no setup tray, nothing in the rail", async () => {
    setWidth(1600);
    render(<App link={null} history={createMemoryHistory({ initialEntries: ["/home"] })} />);
    expect(await within(await screen.findByRole("main")).findByRole("alert")).toHaveTextContent("cindro-core isn't reachable");
    expect(within(main()).queryByRole("region", { name: "Coming up" })).toBeNull();
    expect(within(main()).queryByRole("button", { name: /Finish setting up/ })).toBeNull();
    expect(screen.queryByText("Routines, reminders and briefings show here.")).toBeNull();
    expect(screen.queryByText("No work running.")).toBeNull();
    expect(screen.queryByText("No other devices paired yet.")).toBeNull();
  });

  it("with Core refusing from the start, shows only the alert and its fix", async () => {
    const c = core();
    c.refuseKeys();
    renderApp("/home", c, 1600);
    const alert = await within(await screen.findByRole("main")).findByRole("alert");
    expect(within(alert).getByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(within(main()).queryAllByRole("region")).toHaveLength(0);
    expect(within(main()).queryByRole("button", { name: /Finish setting up/ })).toBeNull();
    expect(screen.queryByText("No other devices paired yet.")).toBeNull();
    expect(screen.queryByText("Routines, reminders and briefings show here.")).toBeNull();
  });
});

describe("the activity rail", () => {
  it("shows Now, Coming up and Devices beside Team and Inbox on wide windows", async () => {
    renderApp("/team", core(), 1600);
    const side = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('[data-region="side"]');
      expect(el).not.toBeNull();
      return el as HTMLElement;
    });
    await waitFor(() => { expect(side).toHaveTextContent("Fix the login page"); });
    expect(within(side).getByRole("heading", { name: "Now" })).toBeInTheDocument();
    expect(within(side).getByRole("heading", { name: "Coming up" })).toBeInTheDocument();
    expect(within(side).getByRole("heading", { name: "Devices" })).toBeInTheDocument();
    await waitFor(() => { expect(side).toHaveTextContent("Morning briefing"); });
    await waitFor(() => { expect(side).toHaveTextContent("Pixel"); });
  });

  it("doesn't say no devices are paired before Core has answered", async () => {
    const c = core();
    c.handle("devices.overview", () => c.defer());
    c.handle("schedule.list", () => c.defer());
    renderApp("/team", c, 1600);
    const side = await waitFor(() => document.querySelector<HTMLElement>('[data-region="side"]') ?? Promise.reject(new Error("no side")));
    await waitFor(() => { expect(c.seen("devices.overview")).toHaveLength(1); });
    await waitFor(() => { expect(side).toHaveTextContent("Fix the login page"); });
    expect(side).not.toHaveTextContent("No other devices paired yet.");
    expect(side).not.toHaveTextContent("Routines, reminders and briefings show here.");
  });

  it("says plainly when nothing runs", async () => {
    const c = core();
    c.handle("jobs.list", () => ({ jobs: [] }));
    renderApp("/team", c, 1600);
    const side = await waitFor(() => document.querySelector<HTMLElement>('[data-region="side"]') ?? Promise.reject(new Error("no side")));
    await waitFor(() => { expect(side).toHaveTextContent("No work running."); });
    await act(async () => { await Promise.resolve(); });
  });
});

const side = () =>
  waitFor(() => document.querySelector<HTMLElement>('[data-region="side"]') ?? Promise.reject(new Error("no side")));

describe("the activity rail adds to the page (S02 review: plan 7; UI 4, 10, 13, 17, 18)", () => {
  it("on Home, shows the team with what each is doing and the devices, not the page again", async () => {
    const { history } = renderApp("/home", core(), 1600);
    const rail = await side();
    await waitFor(() => { expect(within(rail).getByRole("heading", { name: "Team" })).toBeInTheDocument(); });
    expect(within(rail).getByRole("heading", { name: "Devices" })).toBeInTheDocument();
    expect(within(rail).queryByRole("heading", { name: "Now" })).toBeNull();
    expect(within(rail).queryByRole("heading", { name: "Coming up" })).toBeNull();
    await waitFor(() => { expect(rail).toHaveTextContent("Forge"); });
    expect(rail).not.toHaveTextContent("Morning briefing");
    fireEvent.click(within(rail).getByRole("button", { name: /Forge/ }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/forge"); });
  });

  it("opens live work in its chat and a routine on its bot's page", async () => {
    const { history } = renderApp("/inbox", core(), 1600);
    const rail = await side();
    fireEvent.click(await within(rail).findByRole("link", { name: /Fix the login page/ }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/forge/s/s_forge"); });
    // On a bot's page the side slot is its panel (S08), so the routine is pressed from the rail again.
    act(() => { history.push("/inbox"); });
    fireEvent.click(await within(await side()).findByRole("button", { name: /Morning briefing/ }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
  });

  it("keeps each title to one line, with the whole title on hover", async () => {
    renderApp("/inbox", core(), 1600);
    const rail = await side();
    const title = await within(rail).findByTitle("Fix the login page");
    expect(title).toHaveAttribute("data-clamp", "1");
  });

  it("gives every empty part one next step", async () => {
    const c = core();
    c.handle("jobs.list", () => ({ jobs: [] }));
    c.handle("schedule.list", () => ({ schedules: [] }));
    c.handle("devices.overview", () => ({ devices: [] }));
    const { history } = renderApp("/inbox", c, 1600);
    const rail = await side();
    fireEvent.click(await within(rail).findByRole("button", { name: "Give Cindro a task" }));
    await waitFor(() => { expect(history.location.search).toContain("ask="); });
    fireEvent.click(await within(await side()).findByRole("button", { name: "Set up a routine" }));
    await waitFor(() => { expect(history.location.search).toContain("Every+weekday"); });
    fireEvent.click(await within(await side()).findByRole("button", { name: "Pair your phone" }));
    await waitFor(() => { expect(history.location.search).toContain("sheet=connected"); });
  });

  it("offline, keeps the last known Coming up and devices with their age", async () => {
    const now = Date.now();
    const saved = new QueryClient();
    saved.setQueryData(
      ["proactive", "schedules"],
      { schedules: [{ id: "r1", name: "Water the plants", kind: "job", bot_id: "exec", enabled: true, next_run: now + 2 * HOUR }] },
      { updatedAt: now - 5 * 60_000 },
    );
    saved.setQueryData(["devices"], { devices: [{ id: "d1", name: "Pixel", kind: "phone", online: true }] }, { updatedAt: now - 5 * 60_000 });
    localStorage.setItem("cindro.query", JSON.stringify({ v: 1, savedAt: now - 5 * 60_000, state: dehydrate(saved) }));
    const c = core();
    c.refuseKeys();
    renderApp("/inbox", c, 1600);
    const rail = await side();
    await waitFor(() => { expect(rail).toHaveTextContent("Water the plants"); });
    expect(rail).toHaveTextContent("Pixel");
    expect(rail).toHaveTextContent("Updated 5 min ago");
    expect(within(rail).queryByRole("heading", { name: "Now" })).toBeNull();
  });

  it("before Core first answers, holds the rail's shape instead of an empty column", async () => {
    const c = core();
    c.handle("jobs.list", () => c.defer());
    renderApp("/inbox", c, 1600);
    const rail = await side();
    expect(await within(rail).findByRole("status", { name: "Loading" })).toBeInTheDocument();
  });

  it("fades its parts in after the page's", async () => {
    renderApp("/inbox", core(), 1600);
    const rail = await side();
    await waitFor(() => { expect(within(rail).getAllByRole("region")).toHaveLength(3); });
    expect(within(rail).getAllByRole("region").map((r) => r.dataset.delayStep)).toEqual(["2", "3", "4"]);
  });
});

describe("Home's lists move in place (S02 review: UI 1)", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("keeps an ask handled elsewhere for a moment as Handled, then lets it go", async () => {
    fakeTime(T0);
    const { c } = renderApp();
    const needs = await region("Needs you");
    await waitFor(() => { expect(needs).toHaveTextContent("Send the invoice to Dana?"); });
    act(() => { c.emit("approval.resolved", { approval_id: "ap_1", decision: "approve" }); });
    await waitFor(() => { expect(within(needs).getByText("Handled")).toBeInTheDocument(); });
    expect(needs).toHaveTextContent("Send the invoice to Dana?");
    expect(within(needs).queryByRole("button", { name: /Send the invoice to Dana\?/ })).toBeNull();
    await advance(ms("handledHold") + 100);
    await waitFor(() => { expect(needs).not.toHaveTextContent("Send the invoice to Dana?"); });
    expect(needs).toHaveTextContent("Which branch?");
  });
});

describe("Home's header, briefing and problems (S02 review: plan 3, 4, 6; UI 21)", () => {
  it("greets you beside the executive's face, with the date and a live summary", async () => {
    const { history } = renderApp();
    const m = await screen.findByRole("main");
    await waitFor(() => { expect(m).toHaveTextContent(/Good (morning|afternoon|evening)/); });
    await waitFor(() => { expect(m).toHaveTextContent("2 things need you · 1 task running · Next: Morning briefing in 20 min"); });
    fireEvent.click(within(m).getByRole("button", { name: "Open Cindro" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
  });

  it("shows the latest briefing with one way into it", async () => {
    const { history } = renderApp();
    const brief = await region("Briefing");
    await waitFor(() => { expect(brief).toHaveTextContent("Your morning brief"); });
    expect(within(brief).getAllByRole("button")).toHaveLength(1);
    fireEvent.click(within(brief).getByRole("button", { name: /Open/ }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
    expect(history.location.search).toContain("card=briefing");
  });

  it("lists a broken sign-in in plain words with its one fix", async () => {
    const { history } = renderApp("/home", core({ auth: { codex: { ok: false, detail: "Signed out of ChatGPT" } } }));
    const needs = await region("Needs you");
    await waitFor(() => { expect(needs).toHaveTextContent("Your ChatGPT sign-in needs fixing"); });
    expect(needs).toHaveTextContent("Signed out of ChatGPT");
    fireEvent.click(within(needs).getByRole("button", { name: /ChatGPT sign-in/ }));
    await waitFor(() => { expect(history.location.pathname).toBe("/setup"); });
  });

  it("lists what a bot suggested for your review, and opens it in the Inbox", async () => {
    const proposals = [{ id: 3, kind: "memory", by: "forge", session_id: "s_forge", payload: { text: "Dana prefers mornings" }, state: "pending", created: 1 }];
    const { history } = renderApp("/home", core({ proposals }));
    const needs = await region("Needs you");
    await waitFor(() => { expect(needs).toHaveTextContent("Dana prefers mornings"); });
    fireEvent.click(within(needs).getByRole("button", { name: /Dana prefers mornings/ }));
    await waitFor(() => { expect(history.location.pathname).toBe("/inbox/needs-you"); });
  });
});

describe("Home's rows lead somewhere (S02 review: plan 7, 8, 12, 16, 18; UI 2, 3, 8, 14, 16, 18, 19)", () => {
  it("each Coming up row carries a small glyph of its kind", async () => {
    renderApp("/home", core(), 1600);
    const next = await region("Coming up");
    await waitFor(() => { expect(next).toHaveTextContent("Morning briefing"); });
    const kinds = (el: HTMLElement) => [...el.querySelectorAll("svg[data-kind]")].map((g) => g.getAttribute("data-kind"));
    expect(kinds(next)).toEqual(["briefing", "routine"]);
    for (const g of next.querySelectorAll("svg[data-kind]")) expect(g).toHaveAttribute("aria-hidden", "true");
  });

  it("each thing that needs you names who asks and when it runs out, and opens on its card", async () => {
    const { history } = renderApp();
    const needs = await region("Needs you");
    const row = await within(needs).findByRole("button", { name: /Send the invoice to Dana\?/ });
    expect(row).toHaveTextContent("Cindro");
    expect(row).toHaveTextContent(/expires in (1 h|59 min)/);
    expect(row).toHaveTextContent("Open");
    fireEvent.click(row);
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec/s/s_exec"); });
    expect(history.location.search).toContain("card=ap_1");
  });

  it("titles Needs you with the count and keeps Open Inbox in its header", async () => {
    const { history } = renderApp();
    const needs = await region("Needs you");
    await waitFor(() => { expect(within(needs).getByRole("heading", { level: 2 })).toHaveTextContent("2 things need you"); });
    fireEvent.click(within(needs).getByRole("button", { name: "Open Inbox" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/inbox/needs-you"); });
  });

  it("when nothing needs you, says so calmly below Happening now, with what was handled", async () => {
    const c = core();
    c.handle("approval.pending", () => ({ approvals: [] }));
    c.handle("question.list", () => ({ questions: [] }));
    const { history } = renderApp("/home", c);
    const needs = await region("Needs you");
    await waitFor(() => { expect(needs).toHaveTextContent("Nothing needs you right now."); });
    const parts = within(main()).getAllByRole("region").map((p) => p.getAttribute("aria-label"));
    expect(parts.slice(0, 3)).toEqual(["Happening now", "Needs you", "Coming up"]);
    fireEvent.click(within(needs).getByRole("button", { name: "See what was handled" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/inbox/updates"); });
  });

  it("Coming up, when empty, offers to set up a routine by asking", async () => {
    const c = core();
    c.handle("schedule.list", () => ({ schedules: [] }));
    const { history } = renderApp("/home", c);
    const next = await region("Coming up");
    fireEvent.click(await within(next).findByRole("button", { name: "Set up a routine" }));
    await waitFor(() => { expect(screen.getByRole("dialog", { name: "Ask" })).toBeInTheDocument(); });
    expect(decodeURIComponent(history.location.search.replace(/\+/g, " "))).toContain("Every weekday at 7:30");
  });

  it("each piece of live work opens its chat and says how long it has run", async () => {
    const { history } = renderApp();
    const now = await region("Happening now");
    const row = await within(now).findByRole("button", { name: /Fix the login page/ });
    expect(row).toHaveTextContent("for 6 min");
    fireEvent.click(row);
    await waitFor(() => { expect(history.location.pathname).toBe("/team/forge/s/s_forge"); });
  });

  it("work waiting for you says so in the waiting colour", async () => {
    const c = core();
    c.handle("jobs.list", () => ({ jobs: [{ id: "j2", session_id: "s_forge", title: "Draft the update", state: "needs_input", status: "Asked you which projects", active: true }] }));
    renderApp("/home", c);
    const now = await region("Happening now");
    const waiting = await within(now).findByText("Waiting for you");
    expect(waiting.dataset.tone).toBe("waiting");
  });

  it("each routine says whose and what kind, and opens that bot", async () => {
    const { history } = renderApp();
    const next = await region("Coming up");
    const row = await within(next).findByRole("button", { name: /Morning briefing/ });
    expect(row).toHaveTextContent("Cindro · Briefing");
    fireEvent.click(row);
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
  });

  it("offline, says how many things were waiting, with a way to them", async () => {
    const { c, link, history } = renderApp();
    const needs = await region("Needs you");
    await waitFor(() => { expect(needs).toHaveTextContent("Which branch?"); });
    c.refuseKeys();
    c.drop();
    await waitFor(() => { expect(link.state).not.toBe("connected"); });
    await waitFor(() => { expect(main()).toHaveTextContent("2 things were waiting when cindro-core went away"); });
    fireEvent.click(within(main()).getByRole("button", { name: "Open Inbox" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/inbox/needs-you"); });
  });

  it("arrow keys move through a list; Home and End jump to its ends", async () => {
    renderApp();
    const needs = await region("Needs you");
    const rows = await waitFor(() => {
      const r = within(needs).getAllByRole("button").filter((b) => b.closest("li"));
      expect(r).toHaveLength(2);
      return r;
    });
    const [first, second] = rows as [HTMLElement, HTMLElement];
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(document.activeElement).toBe(second);
    fireEvent.keyDown(second, { key: "Home" });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "End" });
    expect(document.activeElement).toBe(second);
    fireEvent.keyDown(second, { key: "ArrowUp" });
    expect(document.activeElement).toBe(first);
  });
});
