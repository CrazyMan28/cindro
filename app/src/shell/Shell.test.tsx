/**
 * F09: the frame (PLAN F09, BRIEF §3): desktop top bar Home · Team · Inbox, the ask bar, the live
 * status, STOP and the Cindro face; compact bottom bar; no Settings tab, no menu. Esc closes the
 * top layer and never stops work. Services re-seed the stores on every connect.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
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
  c.handle("emergency.stop", () => ({ ok: true }));
  return c;
}

function setWidth(w: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: w });
  window.dispatchEvent(new Event("resize"));
}

function renderApp(path = "/home", width = 1280, c = core()) {
  setWidth(width);
  const link = new FakeLink(c, { outbox: memoryStore() });
  const history = createMemoryHistory({ initialEntries: [path] });
  const view = render(<App link={link} history={history} />);
  return { c, link, history, view };
}

afterEach(() => { setWidth(1024); });

/** The Now pill's line; Home's Happening now (inside main) may say the same words. */
async function nowPill(text: string) {
  const outside = await waitFor(() => {
    const found = screen.getAllByText(text).filter((el) => !screen.getByRole("main").contains(el));
    expect(found).toHaveLength(1);
    return found;
  });
  return outside[0] as HTMLElement;
}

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

  it("Inbox stops counting an approval once it has run out", async () => {
    const { c } = renderApp();
    await waitFor(() => { expect(screen.getByRole("status", { name: "Connection" })).toHaveTextContent("Connected"); });
    act(() => {
      // Core gives it 300 ms of life; the app counts that from when it heard of it.
      c.emit("approval.requested", { approval_id: "ap_short", session_id: "s_exec", question: "Run it?", options: ["Allow", "Deny"], risk: "low", created_at: 1_000, expires_at: 1_300 });
    });
    await waitFor(() => { expect(screen.getByRole("link", { name: "Inbox, 1 needs you" })).toBeInTheDocument(); });
    await waitFor(() => { expect(screen.getByRole("link", { name: /^Inbox$/ })).toBeInTheDocument(); }, { timeout: 2000 });
  });

  it("the Now pill counts running tasks in plain words", async () => {
    const { c } = renderApp();
    await waitFor(() => { expect(screen.getByRole("status", { name: "Connection" })).toHaveTextContent("Connected"); });
    act(() => {
      c.emit("job.changed", { id: "j1", session_id: "s_exec", bot_id: "exec", state: "running", active: true });
      c.emit("job.changed", { id: "j2", session_id: "s_exec", bot_id: "exec", state: "queued", active: true });
    });
    expect(await nowPill("2 tasks running")).toBeInTheDocument();
    expect(screen.queryByText(/bots? working/)).toBeNull();
  });

  it("with nothing running and two bots waiting on you, the Now pill says so, never \"0 tasks running\"", async () => {
    setWidth(1280);
    const c = core();
    c.handle("bots.list", () => ({ bots: [{ id: "exec", name: "Cindro", standing_session_id: "s_exec" }, { id: "forge", name: "Forge", standing_session_id: "s_forge" }] }));
    render(<App link={new FakeLink(c, { outbox: memoryStore() })} history={createMemoryHistory({ initialEntries: ["/home"] })} />);
    await waitFor(() => { expect(screen.getByRole("status", { name: "Connection" })).toHaveTextContent("Connected"); });
    act(() => {
      for (const sid of ["s_exec", "s_forge"]) c.emit("approval.requested", { approval_id: `ap_${sid}`, session_id: sid, question: "Run it?", options: ["Allow", "Deny"], risk: "low", created_at: 1, expires_at: Date.now() + 60_000 });
    });
    expect(await nowPill("2 waiting on you")).toBeInTheDocument();
    expect(screen.queryByText("0 tasks running")).toBeNull();
  });

  it("Ctrl+K opens Ask; the Apple key does not (no Apple bindings)", async () => {
    renderApp();
    await screen.findByRole("navigation", { name: "Main" });
    act(() => { fireEvent.keyDown(window, { key: "k", metaKey: true }); });
    expect(screen.queryByRole("dialog", { name: "Ask" })).toBeNull();
  });

  it("the Cindro face opens the sheet; Esc closes it and never stops work", async () => {
    const { c, history } = renderApp();
    fireEvent.click(await screen.findByRole("button", { name: "Cindro" }));
    await waitFor(() => { expect(history.location.search).toContain("sheet=you"); });
    expect(screen.getByRole("dialog", { name: "Cindro" })).toBeInTheDocument();
    act(() => { fireEvent.keyDown(window, { key: "Escape" }); });
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Cindro" })).toBeNull(); });
    expect(history.location.search).not.toContain("sheet");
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
    for (const m of ["bots.list", "jobs.list", "question.list", "phone.calls.list"]) expect(c.seen(m), m).toHaveLength(1);
    c.drop();
    await waitFor(() => { expect(link.state).toBe("offline"); });
    await act(async () => { await link.retryNow(); });
    await waitFor(() => { expect(c.seen("approval.pending")).toHaveLength(2); });
    for (const m of ["bots.list", "jobs.list", "question.list", "phone.calls.list"]) expect(c.seen(m), m).toHaveLength(2);
  });

  it("a reconnect clears what Core dropped while the app was away (an approval and a call)", async () => {
    const { c, link } = renderApp();
    await waitFor(() => { expect(screen.getByRole("status", { name: "Connection" })).toHaveTextContent("Connected"); });
    await waitFor(() => { expect(c.seen("phone.calls.list")).toHaveLength(1); });
    act(() => {
      c.emit("approval.requested", { approval_id: "ap_gone", session_id: "s_exec", question: "Run it?", options: ["Allow", "Deny"], risk: "low", created_at: 1, expires_at: Date.now() + 60_000 });
      c.emit("phone.call.changed", { call_id: "call_gone", bot_id: "exec", state: "active" });
    });
    await waitFor(() => { expect(screen.getByRole("link", { name: "Inbox, 1 needs you" })).toBeInTheDocument(); });
    c.drop();
    await waitFor(() => { expect(link.state).toBe("offline"); });
    await act(async () => { await link.retryNow(); });
    await waitFor(() => { expect(c.seen("phone.calls.list")).toHaveLength(2); });
    await waitFor(() => { expect(screen.getByRole("link", { name: /^Inbox$/ })).toBeInTheDocument(); });
  });

  it("STOP (held) calls Core's emergency stop and says so", async () => {
    const { c } = renderApp();
    await waitFor(() => { expect(screen.getByRole("status", { name: "Connection" })).toHaveTextContent("Connected"); });
    const stop = screen.getByRole("button", { name: /STOP/ });
    fireEvent.keyDown(stop, { key: " " });
    await waitFor(() => { expect(c.seen("emergency.stop")).toHaveLength(1); });
    fireEvent.keyUp(stop, { key: " " });
    expect(await screen.findByText("Stopped everything")).toBeInTheDocument();
  });

  it("STOP that Core refuses says it couldn't stop", async () => {
    const { c } = renderApp();
    c.handle("emergency.stop", () => ({ error: { code: "unavailable", message: "busy" } }));
    await waitFor(() => { expect(screen.getByRole("status", { name: "Connection" })).toHaveTextContent("Connected"); });
    const stop = screen.getByRole("button", { name: /STOP/ });
    fireEvent.keyDown(stop, { key: " " });
    expect(await screen.findByText("Couldn't stop. Try again.")).toBeInTheDocument();
    fireEvent.keyUp(stop, { key: " " });
  });
});

describe("layers live in the URL and behave like places (review A5, A13, B7)", () => {
  it("closing the Cindro sheet goes back: Back afterwards does not reopen it", async () => {
    const { history } = renderApp("/team");
    fireEvent.click(await screen.findByRole("link", { name: /^Home/ }));
    await waitFor(() => { expect(history.location.pathname).toBe("/home"); });
    fireEvent.click(screen.getByRole("button", { name: "Cindro" }));
    expect(await screen.findByRole("dialog", { name: "Cindro" })).toBeInTheDocument();
    act(() => { fireEvent.keyDown(window, { key: "Escape" }); });
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Cindro" })).toBeNull(); });
    expect(history.location.pathname).toBe("/home");
    act(() => { history.back(); });
    await waitFor(() => { expect(history.location.pathname).toBe("/team"); });
    expect(screen.queryByRole("dialog", { name: "Cindro" })).toBeNull();
  });

  it("picking a tile replaces the sheet entry, so one Back closes the sheet", async () => {
    const { history } = renderApp();
    fireEvent.click(await screen.findByRole("button", { name: "Cindro" }));
    const dialog = await screen.findByRole("dialog", { name: "Cindro" });
    fireEvent.click(within(dialog).getByRole("button", { name: /^Safety/ }));
    await waitFor(() => { expect(history.location.search).toContain("sheet=safety"); });
    act(() => { history.back(); });
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Cindro" })).toBeNull(); });
    expect(history.location.search).not.toContain("sheet");
  });

  it("a sheet opened from a link (no entry of its own) closes in place", async () => {
    const { history } = renderApp("/home?sheet=about");
    expect(await screen.findByRole("dialog", { name: "Cindro" })).toBeInTheDocument();
    act(() => { fireEvent.keyDown(window, { key: "Escape" }); });
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Cindro" })).toBeNull(); });
    expect(history.location.pathname).toBe("/home");
  });

  it("the sheet takes focus on its active tile, keeps Tab inside, and gives focus back on Back", async () => {
    const { history } = renderApp();
    const face = await screen.findByRole("button", { name: "Cindro" });
    face.focus();
    fireEvent.click(face);
    const dialog = await screen.findByRole("dialog", { name: "Cindro" });
    await waitFor(() => { expect(within(dialog).getByRole("button", { name: /^You/ })).toHaveFocus(); });
    const all = within(dialog).getAllByRole("button");
    const first = all[0];
    const last = all.at(-1);
    if (!first || !last) throw new Error("no buttons");
    last.focus();
    fireEvent.keyDown(last, { key: "Tab" });
    expect(first).toHaveFocus();
    fireEvent.keyDown(first, { key: "Tab", shiftKey: true });
    expect(last).toHaveFocus();
    act(() => { history.back(); });
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Cindro" })).toBeNull(); });
    expect(face).toHaveFocus();
  });

  it("Ask lives in ?ask=, so Back closes it and focus returns", async () => {
    const { history } = renderApp();
    const ask = await screen.findByRole("button", { name: /Ask/ });
    ask.focus();
    act(() => { fireEvent.keyDown(window, { key: "k", ctrlKey: true }); });
    const dialog = await screen.findByRole("dialog", { name: "Ask" });
    await waitFor(() => { expect(history.location.search).toContain("ask="); });
    await waitFor(() => { expect(within(dialog).getByRole("combobox", { name: "Ask" })).toHaveFocus(); });
    act(() => { history.back(); });
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Ask" })).toBeNull(); });
    expect(history.location.search).not.toContain("ask");
    expect(ask).toHaveFocus();
  });

  it("?ask= from a link opens Ask with its text", async () => {
    renderApp("/home?ask=find%20my%20notes");
    const dialog = await screen.findByRole("dialog", { name: "Ask" });
    expect(within(dialog).getByRole("combobox", { name: "Ask" })).toHaveValue("find my notes");
  });
});

describe("keyboard: G then H, T or I (MOTION §4)", () => {
  it("jumps to Home, Team and Inbox, and not while typing", async () => {
    const { history } = renderApp("/team");
    await screen.findByRole("navigation", { name: "Main" });
    act(() => { fireEvent.keyDown(window, { key: "g" }); fireEvent.keyDown(window, { key: "i" }); });
    await waitFor(() => { expect(history.location.pathname).toBe("/inbox/needs-you"); });
    act(() => { fireEvent.keyDown(window, { key: "g" }); fireEvent.keyDown(window, { key: "h" }); });
    await waitFor(() => { expect(history.location.pathname).toBe("/home"); });
    act(() => { fireEvent.keyDown(window, { key: "g" }); fireEvent.keyDown(window, { key: "t" }); });
    await waitFor(() => { expect(history.location.pathname).toBe("/team"); });
    act(() => { fireEvent.keyDown(window, { key: "k", ctrlKey: true }); });
    const box = within(await screen.findByRole("dialog", { name: "Ask" })).getByRole("combobox", { name: "Ask" });
    fireEvent.keyDown(box, { key: "g" });
    fireEvent.keyDown(box, { key: "h" });
    expect(history.location.pathname).toBe("/team");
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

  it("a chat has no floating ask bar: its composer is the one text box", async () => {
    renderApp("/team/exec", 390);
    expect(await screen.findByRole("navigation", { name: "Main" })).toHaveAttribute("data-bar", "bottom");
    expect(screen.queryByRole("button", { name: /Ask/ })).toBeNull();
    expect(document.querySelector("[data-region='ask']")).toBeNull();
  });

  it("the Now pill sits in the top strip, clear of the floating ask bar and any composer", async () => {
    const { c } = renderApp("/home", 390);
    await waitFor(() => { expect(screen.getByRole("status", { name: "Connection" })).toHaveTextContent("Connected"); });
    act(() => { c.emit("job.changed", { id: "j1", session_id: "s_exec", bot_id: "exec", state: "running", active: true }); });
    const now = await nowPill("1 task running");
    expect(now.closest("[data-region='strip']")).not.toBeNull();
    expect(now.closest("[data-region='ask']")).toBeNull();
  });
});

describe("the Now pill and sheet (S07)", () => {
  const busy = (c: FakeCore) => {
    act(() => { c.emit("job.changed", { id: "j1", session_id: "s_exec", title: "Fix CI", state: "running", status: "Reading CI logs", active: true }); });
  };

  it("shows the one busy bot's line, and turns amber when a bot needs an OK", async () => {
    const { c } = renderApp();
    await waitFor(() => { expect(screen.getByRole("status", { name: "Connection" })).toHaveTextContent("Connected"); });
    busy(c);
    const pill = await screen.findByRole("button", { name: /^Now/ });
    // Away from the bot's own page, the pill says whose line it is.
    await waitFor(() => { expect(pill).toHaveTextContent(/^Cindro · Reading CI logs · \d+:\d\d$/); });
    expect(pill).not.toHaveAttribute("data-needs", "true");
    act(() => { c.emit("approval.requested", { approval_id: "ap_1", session_id: "s_exec", question: "Delete the build folder?" }); });
    await waitFor(() => { expect(pill).toHaveAttribute("data-needs", "true"); });
    expect(pill).toHaveTextContent("Delete the build folder?");
  });

  it("on a medium window it opens the Now sheet (?now) with what's running; Back closes it", async () => {
    const { c, history } = renderApp("/home", 900);
    await waitFor(() => { expect(screen.getByRole("status", { name: "Connection" })).toHaveTextContent("Connected"); });
    busy(c);
    fireEvent.click(await screen.findByRole("button", { name: /^Now/ }));
    const sheet = await screen.findByRole("dialog", { name: "Now" });
    expect(history.location.search).toMatch(/now=/);
    await waitFor(() => { expect(sheet).toHaveTextContent("Fix CI"); });
    expect(within(sheet).getByRole("heading", { name: "Coming up" })).toBeInTheDocument();
    act(() => { history.back(); });
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Now" })).toBeNull(); });
  });

  it("on a large window it folds the side column to 56 px and back", async () => {
    const { c } = renderApp("/inbox", 1600);
    await waitFor(() => { expect(screen.getByRole("status", { name: "Connection" })).toHaveTextContent("Connected"); });
    busy(c);
    const side = await waitFor(() => document.querySelector<HTMLElement>('[data-region="side"]') ?? Promise.reject(new Error("no side")));
    await waitFor(() => { expect(within(side).getByRole("heading", { name: "Now" })).toBeInTheDocument(); });
    const pill = screen.getByRole("button", { name: /^Now/ });
    expect(pill).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(pill);
    await waitFor(() => { expect(side.style.width).toBe("56px"); });
    expect(within(side).queryByRole("heading", { name: "Now" })).toBeNull();
    expect(pill).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(pill);
    await waitFor(() => { expect(within(side).getByRole("heading", { name: "Now" })).toBeInTheDocument(); });
  });

  it("the rail's Now lists each busy bot's line", async () => {
    const { c } = renderApp("/inbox", 1600);
    await waitFor(() => { expect(screen.getByRole("status", { name: "Connection" })).toHaveTextContent("Connected"); });
    busy(c);
    const side = await waitFor(() => document.querySelector<HTMLElement>('[data-region="side"]') ?? Promise.reject(new Error("no side")));
    await waitFor(() => { expect(within(side).getByText(/^Reading CI logs · \d+:\d\d$/)).toBeInTheDocument(); });
    expect(side).toHaveTextContent("Cindro");
  });
});

describe("the side column's fold (S07)", () => {
  const busy = (c: FakeCore) => {
    act(() => { c.emit("job.changed", { id: "j1", session_id: "s_exec", title: "Fix CI", state: "running", status: "Reading CI logs", active: true }); });
  };
  const idle = (c: FakeCore) => {
    act(() => { c.emit("job.changed", { id: "j1", session_id: "s_exec", title: "Fix CI", state: "done", status: "", active: false }); });
  };
  const connected = () => waitFor(() => { expect(screen.getByRole("status", { name: "Connection" })).toHaveTextContent("Connected"); });
  const side = () => waitFor(() => document.querySelector<HTMLElement>('[data-region="side"]') ?? Promise.reject(new Error("no side")));
  afterEach(() => { localStorage.clear(); });

  it("folded, it is a face column: each busy bot's face opens its page, and a control expands it", async () => {
    const { c, history } = renderApp("/home", 1600);
    await connected();
    busy(c);
    fireEvent.click(await screen.findByRole("button", { name: /^Now/ }));
    const strip = await side();
    await waitFor(() => { expect(strip.style.width).toBe("56px"); });
    const face = await within(strip).findByRole("link", { name: /Cindro/ });
    expect(within(face).getByRole("img")).toBeInTheDocument();
    fireEvent.click(face);
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
  });

  it("stays reachable after the work ends and the pill goes away", async () => {
    const { c } = renderApp("/inbox", 1600);
    await connected();
    busy(c);
    fireEvent.click(await screen.findByRole("button", { name: /^Now/ }));
    const strip = await side();
    await waitFor(() => { expect(strip.style.width).toBe("56px"); });
    idle(c);
    await waitFor(() => { expect(screen.queryByRole("button", { name: /^Now/ })).toBeNull(); }, { timeout: 8000 });
    const expand = within(strip).getByRole("button", { name: "Show the side column" });
    expect(expand).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(expand);
    await waitFor(() => { expect(within(strip).getByRole("heading", { name: "Now" })).toBeInTheDocument(); });
  }, 15_000);

  it("] folds and unfolds it (never while typing); on a medium window it opens the Now sheet", async () => {
    const { view } = renderApp("/home", 1600);
    await connected();
    const strip = await side();
    act(() => { fireEvent.keyDown(window, { key: "]" }); });
    await waitFor(() => { expect(strip.style.width).toBe("56px"); });
    act(() => { fireEvent.keyDown(window, { key: "]" }); });
    await waitFor(() => { expect(strip.style.width).not.toBe("56px"); });
    const box = document.createElement("textarea");
    document.body.append(box);
    act(() => { fireEvent.keyDown(box, { key: "]" }); });
    expect(strip.style.width).not.toBe("56px");
    box.remove();
    view.unmount();
    renderApp("/home", 900);
    await connected();
    act(() => { fireEvent.keyDown(window, { key: "]" }); });
    expect(await screen.findByRole("dialog", { name: "Now" })).toBeInTheDocument();
  });

  it("is remembered on this device", async () => {
    const first = renderApp("/home", 1600);
    await connected();
    act(() => { fireEvent.keyDown(window, { key: "]" }); });
    await waitFor(async () => { expect((await side()).style.width).toBe("56px"); });
    first.view.unmount();
    renderApp("/home", 1600);
    await connected();
    await waitFor(async () => { expect((await side()).style.width).toBe("56px"); });
  });
});

describe("the Now pill's words (S07)", () => {
  const two = () => {
    const c = core();
    c.handle("bots.list", () => ({ bots: [{ id: "exec", name: "Cindro", standing_session_id: "s_exec" }, { id: "forge", name: "Forge", standing_session_id: "s_forge" }] }));
    return c;
  };
  const connected = () => waitFor(() => { expect(screen.getByRole("status", { name: "Connection" })).toHaveTextContent("Connected"); });
  const turn = (c: FakeCore, sid: string, seq: number) => {
    act(() => { c.emit("session.event", { session_id: sid, seq, ts: Date.now(), ev: { kind: "turn_started" } }); });
  };

  it("two bots thinking with no task read 2 bots working, never 0 tasks running", async () => {
    const c = two();
    renderApp("/home", 1280, c);
    await connected();
    turn(c, "s_exec", 1);
    turn(c, "s_forge", 1);
    const pill = await screen.findByRole("button", { name: /^Now/ });
    await waitFor(() => { expect(pill).toHaveTextContent("2 bots working"); });
    expect(pill).not.toHaveTextContent("0 tasks");
  });

  it("when a bot needs you, the pill says who and what, even with others busy", async () => {
    const c = two();
    renderApp("/home", 1280, c);
    await connected();
    turn(c, "s_exec", 1);
    act(() => { c.emit("approval.requested", { approval_id: "ap_1", session_id: "s_forge", question: "Delete the build folder?" }); });
    const pill = await screen.findByRole("button", { name: /^Now/ });
    await waitFor(() => { expect(pill).toHaveTextContent("Forge needs you: Delete the build folder?"); });
    expect(pill).toHaveAttribute("data-needs", "true");
  });

  it("on the bot's own page the pill reads just its line", async () => {
    const { c } = renderApp("/team/exec", 1280);
    await connected();
    act(() => { c.emit("job.changed", { id: "j1", session_id: "s_exec", title: "Fix CI", state: "running", status: "Reading CI logs", active: true }); });
    const pill = await screen.findByRole("button", { name: /^Now/ });
    await waitFor(() => { expect(pill).toHaveTextContent(/^Reading CI logs · \d+:\d\d$/); });
  });

  it("stays the same control (focus kept) as one busy bot becomes two", async () => {
    const c = two();
    renderApp("/home", 1280, c);
    await connected();
    turn(c, "s_exec", 1);
    const pill = await screen.findByRole("button", { name: /^Now/ });
    pill.focus();
    turn(c, "s_forge", 1);
    await waitFor(() => { expect(screen.getByRole("button", { name: /^Now/ })).toHaveTextContent("2 bots working"); });
    expect(screen.getByRole("button", { name: /^Now/ })).toBe(pill);
    expect(document.activeElement).toBe(pill);
  });

  it("holding Done, the pill is green, not live blue", async () => {
    const { c } = renderApp("/home", 1280);
    await connected();
    turn(c, "s_exec", 1);
    const pill = await screen.findByRole("button", { name: /^Now/ });
    act(() => { c.emit("session.event", { session_id: "s_exec", seq: 2, ts: Date.now(), ev: { kind: "final" } }); });
    await waitFor(() => { expect(pill).toHaveTextContent("Done"); });
    expect(pill).toHaveAttribute("data-tone", "done");
  });

  it("where there is no side column (the connect page), it still opens Now, as a sheet", async () => {
    const { c } = renderApp("/connect", 1280);
    await connected();
    act(() => { c.emit("job.changed", { id: "j1", session_id: "s_exec", title: "Fix CI", state: "running", status: "Reading CI logs", active: true }); });
    const pill = await screen.findByRole("button", { name: /^Now/ });
    expect(pill).toBeEnabled();
    fireEvent.click(pill);
    expect(await screen.findByRole("dialog", { name: "Now" })).toBeInTheDocument();
  });
});

describe("the Now sheet (S07)", () => {
  const busy = (c: FakeCore) => {
    act(() => { c.emit("job.changed", { id: "j1", session_id: "s_exec", title: "Fix CI", state: "running", status: "Reading CI logs", active: true }); });
  };
  const connected = () => waitFor(() => { expect(screen.getByRole("status", { name: "Connection" })).toHaveTextContent("Connected"); });

  it("grows from the pill and gives focus back to it when it closes", async () => {
    const { c, history } = renderApp("/home", 900);
    await connected();
    busy(c);
    const pill = await screen.findByRole("button", { name: /^Now/ });
    pill.focus();
    fireEvent.click(pill);
    const sheet = await screen.findByRole("dialog", { name: "Now" });
    expect(sheet.style.transformOrigin).not.toBe("");
    act(() => { history.back(); });
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Now" })).toBeNull(); });
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Now/ })); });
  });

  it("says Now once: its title, not a second Now heading", async () => {
    const { c } = renderApp("/home", 900);
    await connected();
    busy(c);
    fireEvent.click(await screen.findByRole("button", { name: /^Now/ }));
    const sheet = await screen.findByRole("dialog", { name: "Now" });
    await waitFor(() => { expect(sheet).toHaveTextContent("Coming up"); });
    expect(within(sheet).getAllByText("Now").filter((el) => !el.closest("[class*='srOnly']"))).toHaveLength(1);
  });

  it("widening the window closes it once, however many resize events come", async () => {
    const { c, history } = renderApp("/home", 900);
    await connected();
    busy(c);
    fireEvent.click(await screen.findByRole("button", { name: /^Now/ }));
    await screen.findByRole("dialog", { name: "Now" });
    // A browser's Back lands later; until then the URL still says ?now.
    const back = vi.spyOn(history, "back").mockImplementation(() => undefined);
    for (const w of [1100, 1150, 1200]) act(() => { setWidth(w); });
    await act(async () => { await Promise.resolve(); });
    expect(back).toHaveBeenCalledTimes(1);
    back.mockRestore();
  });
});

describe("the rail's Now (S07)", () => {
  const run = (c: FakeCore, id: string, title: string, sid = "s_exec") => {
    act(() => { c.emit("job.changed", { id, session_id: sid, title, state: "running", status: "", active: true }); });
  };
  const side = () => waitFor(() => document.querySelector<HTMLElement>('[data-region="side"]') ?? Promise.reject(new Error("no side")));

  it("each busy bot is a link to its page; its other tasks sit under it, oldest first, each with a timer; the one its line names isn't listed again", async () => {
    const { c, history } = renderApp("/inbox", 1600);
    await waitFor(() => { expect(screen.getByRole("status", { name: "Connection" })).toHaveTextContent("Connected"); });
    run(c, "j1", "Tidy the downloads folder");
    const rail = await side();
    const bot = await within(rail).findByRole("link", { name: /^Cindro/ });
    await waitFor(() => { expect(bot).toHaveTextContent(/Tidy the downloads folder · \d+:\d\d/); });
    expect(within(rail).queryAllByRole("link", { name: /^Tidy the downloads folder/ })).toEqual([]);
    run(c, "j2", "Find a cheaper phone plan");
    run(c, "j3", "Plan Saturday's trip");
    await waitFor(() => { expect(bot).toHaveTextContent("Plan Saturday's trip"); });
    const tasks = within(rail).getAllByRole("link").filter((l) => l !== bot && /phone plan|downloads folder/.test(l.textContent));
    expect(tasks.map((l) => l.textContent.replace(/ · \d+:\d\d$/, ""))).toEqual(["Tidy the downloads folder", "Find a cheaper phone plan"]);
    expect(tasks[0]).toHaveTextContent(/ · \d+:\d\d$/);
    fireEvent.click(bot);
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
  });

  it("a bot with no name reads A bot, never its id", async () => {
    const c = core();
    c.handle("bots.list", () => ({ bots: [{ id: "exec", name: "Cindro", standing_session_id: "s_exec" }, { id: "bot_7f3a", name: "", standing_session_id: "s_7f3a" }] }));
    renderApp("/inbox", 1600, c);
    await waitFor(() => { expect(screen.getByRole("status", { name: "Connection" })).toHaveTextContent("Connected"); });
    run(c, "j1", "Sort the photos", "s_7f3a");
    const rail = await side();
    await within(rail).findByRole("link", { name: /^A bot/ });
    expect(rail).not.toHaveTextContent("bot_7f3a");
  });

  it("no empty list when no busy bot has words yet", async () => {
    const { c } = renderApp("/inbox", 1600);
    await waitFor(() => { expect(screen.getByRole("status", { name: "Connection" })).toHaveTextContent("Connected"); });
    run(c, "j1", "");
    const rail = await side();
    await within(rail).findByRole("heading", { name: "Now" });
    expect(within(rail).queryByRole("list", { name: "What each bot is doing" })).toBeNull();
  });

  it("in a bot's chat the composer takes the floating ask's place (S05 fixes): nothing floats over it", async () => {
    renderApp("/team/exec", 390);
    await screen.findByRole("navigation", { name: "Main" });
    await waitFor(() => { expect(screen.getByRole("status", { name: "Connection" })).toHaveTextContent("Connected"); });
    expect(document.querySelector("[data-region='ask']")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Ask/ })).toBeNull();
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
