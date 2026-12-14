/**
 * S02 Home (BRIEF §3, FEATURES P.home-dashboard): Needs you lists what waits, Happening now the
 * live work, Coming up the next routines with countdowns, and the setup tray says what's left.
 * No sample data: with Core down only the alert and the last known times (labelled) show.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../../app";
import { FakeCore, FakeLink } from "../../protocol/link/FakeLink";
import { memoryStore } from "../../protocol/outbox";

const HOUR = 3_600_000;

function core(opts: { objectives?: Record<string, string> } = {}) {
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
  c.handle("schedule.list", () => ({
    schedules: [{ id: "sched_1", name: "Morning check", kind: "job", bot_id: "exec", enabled: true, next_run: now + 2 * HOUR + 30_000 }],
  }));
  c.handle("checkin.list", () => ({
    checkins: [{ id: "sched_b", name: "Morning briefing", kind: "briefing", bot_id: "exec", enabled: true, next_run: now + 20 * 60_000 }],
  }));
  c.handle("briefing.list", () => ({ briefings: [] }));
  c.handle("onboarding.get", () => ({ done: false, objectives: opts.objectives ?? { identity: "done", devices: "open", goals: "open", memory: "open" } }));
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
    renderApp("/home", core({ objectives: { identity: "done" } }));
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
    expect(stale).toHaveTextContent("From just now");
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

  it("says plainly when nothing runs", async () => {
    const c = core();
    c.handle("jobs.list", () => ({ jobs: [] }));
    renderApp("/home", c, 1600);
    const side = await waitFor(() => document.querySelector<HTMLElement>('[data-region="side"]') ?? Promise.reject(new Error("no side")));
    await waitFor(() => { expect(side).toHaveTextContent("No work running."); });
    await act(async () => { await Promise.resolve(); });
  });
});
