/**
 * F09 pages (X9 "no sample data, ever", DESIGN §0 rule 4): a page claims nothing it hasn't heard
 * from Core. Not connected, the page says cindro-core isn't reachable with the one fix (Retry,
 * or Connect when this build has no link); the sections speak only once the stores are seeded;
 * every empty state carries one next step.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../app";
import { FakeCore, FakeLink } from "../protocol/link/FakeLink";
import { memoryStore } from "../protocol/outbox";

function core() {
  const c = new FakeCore();
  c.handle("ping", () => ({ pong: true }));
  c.handle("session.subscribe", (p) => ({ subscribed: p.session_ids }));
  c.handle("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
  c.handle("bots.list", () => ({ bots: [{ id: "exec", name: "Cindro", standing_session_id: "s_exec" }] }));
  c.handle("jobs.list", () => ({ jobs: [] }));
  c.handle("approval.pending", () => ({ approvals: [] }));
  c.handle("question.list", () => ({ questions: [] }));
  c.handle("phone.calls.list", () => ({ live: [] }));
  // Home's own reads (S02): Core always answers these.
  c.handle("schedule.list", () => ({ schedules: [] }));
  c.handle("onboarding.get", () => ({ done: true, objectives: {} }));
  return c;
}

function setWidth(w: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: w });
  window.dispatchEvent(new Event("resize"));
}

function renderApp(path = "/home", c = core(), withLink = true) {
  setWidth(1280);
  const link = withLink ? new FakeLink(c, { outbox: memoryStore() }) : null;
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App link={link} history={history} />);
  return { c, link, history };
}

const main = () => screen.getByRole("main");
const connected = () => waitFor(() => { expect(screen.getByRole("status", { name: "Connection" })).toHaveTextContent("Connected"); });

afterEach(() => { setWidth(1024); });

describe("no sample data (X9)", () => {
  it("with no link, Home says cindro-core isn't reachable and offers Connect, not empty sections", async () => {
    const { history } = renderApp("/home", core(), false);
    expect(await screen.findByRole("heading", { level: 1, name: "Today" })).toBeInTheDocument();
    const alert = within(main()).getByRole("alert");
    expect(alert).toHaveTextContent("cindro-core isn't reachable");
    expect(screen.queryByText("Nothing needs you right now.")).toBeNull();
    expect(screen.queryByText("No work running.")).toBeNull();
    fireEvent.click(within(alert).getByRole("button", { name: "Connect" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/connect"); });
  });

  it("offline, the page says so with Retry; Retry brings the sections back", async () => {
    const { c, link } = renderApp();
    await connected();
    await waitFor(() => { expect(within(main()).getByText("Nothing needs you right now.")).toBeInTheDocument(); });
    c.drop();
    await waitFor(() => { expect(link?.state).toBe("offline"); });
    const alert = await within(main()).findByRole("alert");
    expect(alert).toHaveTextContent("cindro-core isn't reachable");
    expect(within(main()).queryByText("Nothing needs you right now.")).toBeNull();
    await act(async () => { fireEvent.click(within(alert).getByRole("button", { name: "Retry" })); await Promise.resolve(); });
    await waitFor(() => { expect(within(main()).getByText("Nothing needs you right now.")).toBeInTheDocument(); });
    expect(within(main()).queryByRole("alert")).toBeNull();
  });

  it("connected but not yet seeded, the sections claim nothing", async () => {
    const c = core();
    c.handle("approval.pending", () => c.defer());
    renderApp("/home", c);
    await connected();
    await waitFor(() => { expect(c.seen("approval.pending")).toHaveLength(1); });
    expect(within(main()).queryByText("Nothing needs you right now.")).toBeNull();
    expect(within(main()).queryByRole("alert")).toBeNull();
    act(() => { c.settle("approval.pending", { approvals: [] }); });
    await waitFor(() => { expect(within(main()).getByText("Nothing needs you right now.")).toBeInTheDocument(); });
  });

  it("Needs you says how many things wait, with a way to them", async () => {
    const { c, history } = renderApp();
    await connected();
    await waitFor(() => { expect(within(main()).getByText("Nothing needs you right now.")).toBeInTheDocument(); });
    act(() => {
      c.emit("approval.requested", { approval_id: "ap_1", session_id: "s_exec", question: "Run it?", options: ["Allow", "Deny"], risk: "low", created_at: 1, expires_at: Date.now() + 60_000 });
    });
    const needs = within(main()).getByRole("region", { name: "Needs you" });
    await waitFor(() => { expect(needs).toHaveTextContent("1 thing needs you"); });
    fireEvent.click(within(needs).getByRole("button", { name: "Open Inbox" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/inbox/needs-you"); });
  });

  it("Happening now, when nothing runs, offers to give Cindro a task", async () => {
    const { history } = renderApp();
    await connected();
    const now = await within(main()).findByRole("region", { name: "Happening now" });
    await waitFor(() => { expect(now).toHaveTextContent("No work running."); });
    fireEvent.click(within(now).getByRole("button", { name: "Give Cindro a task" }));
    await waitFor(() => { expect(screen.getByRole("dialog", { name: "Ask" })).toBeInTheDocument(); });
    expect(history.location.search).toContain("ask=");
  });
});

describe("no dead ends (C22, B13)", () => {
  it("Team has one next step: ask Cindro", async () => {
    renderApp("/team");
    await connected();
    const button = await within(main()).findByRole("button", { name: "Ask Cindro" });
    fireEvent.click(button);
    await waitFor(() => { expect(screen.getByRole("dialog", { name: "Ask" })).toBeInTheDocument(); });
  });

  it("an empty Inbox segment leads back to Today", async () => {
    const { history } = renderApp("/inbox/updates");
    await connected();
    fireEvent.click(await within(main()).findByRole("button", { name: "Back to Today" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/home"); });
  });

  it("Inbox's Needs you says nothing waits once seeded, and leads back to Today", async () => {
    renderApp("/inbox/needs-you");
    await connected();
    expect(await within(main()).findByRole("heading", { level: 2, name: "Nothing needs you" })).toBeInTheDocument();
    expect(within(main()).getByRole("button", { name: "Back to Today" })).toBeInTheDocument();
  });

  it("Connect, with a link that's down, offers Retry; and always a way back", async () => {
    const { c, link } = renderApp("/connect");
    await connected();
    c.drop();
    await waitFor(() => { expect(link?.state).toBe("offline"); });
    const retry = await within(main()).findByRole("button", { name: "Retry" });
    fireEvent.click(retry);
    await waitFor(() => { expect(link?.state).toBe("connected"); });
    expect(within(main()).getByRole("button", { name: "Back to Today" })).toBeInTheDocument();
  });
});
