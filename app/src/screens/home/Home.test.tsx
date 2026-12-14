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
import { wait } from "../../design/motion";
import { FakeCore, FakeLink } from "../../protocol/link/FakeLink";
import { memoryStore } from "../../protocol/outbox";

const HOUR = 3_600_000;

function core(opts: { objectives?: Record<string, string>; done?: boolean } = {}) {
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
    jobs: [{ id: "j1", session_id: "s_forge", title: "Fix the login page", state: "running", status: "Running the tests", active: true }],
  }));
  c.handle("approval.pending", () => ({
    approvals: [{ approval_id: "ap_1", session_id: "s_exec", question: "Send the invoice to Dana?", created_at: 1, expires_at: now + HOUR }],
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
    const parts = within(main()).getAllByRole("region");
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
  it("shows Now, Coming up and Devices beside the page on wide windows", async () => {
    renderApp("/home", core(), 1600);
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
    renderApp("/home", c, 1600);
    const side = await waitFor(() => document.querySelector<HTMLElement>('[data-region="side"]') ?? Promise.reject(new Error("no side")));
    await waitFor(() => { expect(side).toHaveTextContent("No work running."); });
    await act(async () => { await Promise.resolve(); });
  });
});
