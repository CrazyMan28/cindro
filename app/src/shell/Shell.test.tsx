/**
 * F09: the frame (PLAN F09, BRIEF §3): desktop top bar Home · Team · Inbox, the ask bar, the live
 * status, STOP and the Cindro face; compact bottom bar; no Settings tab, no menu. Esc closes the
 * top layer and never stops work. Services re-seed the stores on every connect.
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
  c.handle("emergency.stop", () => ({ ok: true }));
  return c;
}

function setWidth(w: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: w });
  window.dispatchEvent(new Event("resize"));
}

function renderApp(path = "/home", width = 1280) {
  setWidth(width);
  const c = core();
  const link = new FakeLink(c, { outbox: memoryStore() });
  const history = createMemoryHistory({ initialEntries: [path] });
  const view = render(<App link={link} history={history} />);
  return { c, link, history, view };
}

afterEach(() => { setWidth(1024); });

describe("the frame on desktop", () => {
  it("top bar: Home, Team, Inbox, the ask bar, the status, STOP and the Cindro face; no Settings, no menu", async () => {
    renderApp();
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(nav).toHaveAttribute("data-bar", "top");
    for (const name of ["Home", "Team", "Inbox"]) expect(within(nav).getByRole("link", { name: new RegExp(`^${name}`) })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Ask/ })).toHaveAttribute("aria-keyshortcuts", "Control+K");
    expect(screen.getByRole("button", { name: /STOP/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cindro" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /settings/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /menu|settings/i })).toBeNull();
    await waitFor(() => { expect(screen.getByRole("status", { name: "Connection" })).toHaveTextContent("Connected"); });
  });

  it("the links go where they say", async () => {
    const { history } = renderApp();
    fireEvent.click(await screen.findByRole("link", { name: /^Team/ }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team"); });
    expect(screen.getByRole("heading", { level: 1, name: "Team" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("link", { name: /^Inbox/ }));
    await waitFor(() => { expect(history.location.pathname).toBe("/inbox/needs-you"); });
  });

  it("/ goes to /home; an unknown place goes home too", async () => {
    const { history } = renderApp("/");
    await waitFor(() => { expect(history.location.pathname).toBe("/home"); });
    const other = renderApp("/nowhere");
    await waitFor(() => { expect(other.history.location.pathname).toBe("/home"); });
  });

  it("an unknown task kind goes back to the bot's page", async () => {
    const { history } = renderApp("/team/exec/task/teleport");
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
  });

  it("Inbox shows how many things need you", async () => {
    const { c } = renderApp();
    await screen.findByRole("navigation", { name: "Main" });
    await waitFor(() => { expect(screen.getByRole("status", { name: "Connection" })).toHaveTextContent("Connected"); });
    act(() => {
      c.emit("approval.requested", { approval_id: "ap_1", session_id: "s_exec", question: "Run it?", options: ["Allow", "Deny"], risk: "low", created_at: 1, expires_at: Date.now() + 60_000 });
    });
    await waitFor(() => { expect(screen.getByRole("link", { name: "Inbox, 1 needs you" })).toBeInTheDocument(); });
  });

  it("the Cindro face opens the sheet; Esc closes it and never stops work", async () => {
    const { c, history } = renderApp();
    fireEvent.click(await screen.findByRole("button", { name: "Cindro" }));
    await waitFor(() => { expect(history.location.search).toMatchObject({ sheet: "you" }); });
    expect(screen.getByRole("dialog", { name: "Cindro" })).toBeInTheDocument();
    act(() => { fireEvent.keyDown(window, { key: "Escape" }); });
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Cindro" })).toBeNull(); });
    expect(history.location.search).not.toHaveProperty("sheet");
    act(() => { fireEvent.keyDown(window, { key: "Escape" }); });
    expect(c.seen("emergency.stop")).toHaveLength(0);
    expect(c.seen("session.cancel")).toHaveLength(0);
  });

  it("Ctrl+K opens Ask; Esc closes it", async () => {
    renderApp();
    await screen.findByRole("navigation", { name: "Main" });
    act(() => { fireEvent.keyDown(window, { key: "k", ctrlKey: true }); });
    expect(await screen.findByRole("dialog", { name: "Ask" })).toBeInTheDocument();
    act(() => { fireEvent.keyDown(window, { key: "Escape" }); });
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Ask" })).toBeNull(); });
  });

  it("services seed the stores on connect and again after a reconnect", async () => {
    const { c, link } = renderApp();
    await waitFor(() => { expect(c.seen("approval.pending")).toHaveLength(1); });
    for (const m of ["bots.list", "jobs.list", "question.list"]) expect(c.seen(m)).toHaveLength(1);
    c.drop();
    await waitFor(() => { expect(link.state).toBe("offline"); });
    await act(async () => { await link.retryNow(); });
    await waitFor(() => { expect(c.seen("approval.pending")).toHaveLength(2); });
  });
});

describe("the frame on compact (Android and the Dock)", () => {
  it.each([390, 540])("%i px: bottom bar Home · Team · Inbox, the ask bar, STOP and the Cindro face", async (w) => {
    renderApp("/home", w);
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(nav).toHaveAttribute("data-bar", "bottom");
    for (const name of ["Home", "Team", "Inbox"]) expect(within(nav).getByRole("link", { name: new RegExp(`^${name}`) })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Ask/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /STOP/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cindro" })).toBeInTheDocument();
  });
});

describe("setup hides the bars", () => {
  it("/setup has no navigation", async () => {
    renderApp("/setup");
    expect(await screen.findByRole("main")).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();
  });
});

describe("with no link", () => {
  it("the pill says Not connected and Connect goes to /connect", async () => {
    setWidth(1280);
    const history = createMemoryHistory({ initialEntries: ["/home"] });
    render(<App link={null} history={history} />);
    const pill = await screen.findByRole("status", { name: "Connection" });
    expect(pill).toHaveTextContent("Not connected");
    fireEvent.click(within(pill).getByRole("button", { name: "Connect" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/connect"); });
  });
});
