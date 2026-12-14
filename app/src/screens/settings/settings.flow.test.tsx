/**
 * S12: Settings live in the Cindro sheet (F09). The four tiles carry live summaries and open their
 * panel in place; search finds rows across tiles and highlights the words; every panel ends with
 * Ask Cindro instead; host-only rows are hidden on a client or a phone with one note; the computer
 * toggle waits for your fingerprint and lands when Core applies it (X5).
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../../app";
import type { LinkRole } from "../../protocol/contractA/errors";
import { FakeCore, FakeLink } from "../../protocol/link/FakeLink";
import { memoryStore } from "../../protocol/outbox";

type Obj = Record<string, unknown>;

function core(opts: { computer?: boolean; set?: (p: Obj) => unknown } = {}) {
  let computer = opts.computer ?? false;
  const c = new FakeCore();
  c.handle("ping", () => ({ pong: true }));
  c.handle("session.subscribe", (p) => ({ subscribed: p.session_ids }));
  c.handle("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
  c.handle("bots.list", () => ({ bots: [{ id: "exec", name: "Nova", kind: "executive", standing_session_id: "s_exec" }] }));
  c.handle("bots.standing", (p) => ({ bot_id: p.id, session_id: "s_exec" }));
  c.handle("jobs.list", () => ({ jobs: [] }));
  c.handle("approval.pending", () => ({ approvals: [] }));
  c.handle("question.list", () => ({ questions: [] }));
  c.handle("phone.calls.list", () => ({ live: [] }));
  c.handle("status.get", () => ({ version: "1.4.2", uptime_s: 10 }));
  c.handle("onboarding.get", () => ({ version: 2, phase: "completed", done: true, objectives: { identity: "addressed", preferences: "open", connections: "open", devices: "addressed" } }));
  c.handle("settings.get", () => ({ api_keys_set: {}, let_jarvis_use_computer: computer }));
  c.handle("settings.set", (p) => {
    if (opts.set) return opts.set(p);
    const patch = p.patch as Obj;
    if (patch.let_jarvis_use_computer === false) computer = false;
    return { ok: true };
  });
  return { c, turnOn: () => { computer = true; } };
}

function setWidth(w: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: w });
  window.dispatchEvent(new Event("resize"));
}

function open(path: string, c: FakeCore, role: LinkRole = "admin", width = 1280) {
  setWidth(width);
  class RoleLink extends FakeLink {
    override get role(): LinkRole {
      return role;
    }
  }
  const link = new RoleLink(c, { outbox: memoryStore() });
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App link={link} history={history} />);
  return { history, link };
}

const sheet = () => screen.findByRole("dialog", { name: "Cindro" });

afterEach(() => { setWidth(1024); });

describe("the four tiles", () => {
  it("carry live summaries from Core, never made-up values", async () => {
    const { c } = core();
    open("/home?sheet=you", c);
    const d = await sheet();
    await waitFor(() => { expect(within(d).getByRole("button", { name: /^You/ })).toHaveAccessibleName(/Nova/); });
    expect(within(d).getByRole("button", { name: /^You/ })).toHaveAccessibleName(/1 to set up/);
    expect(within(d).getByRole("button", { name: /^Connected/ })).toHaveAccessibleName(/1 to set up/);
    await waitFor(() => { expect(within(d).getByRole("button", { name: /^Safety/ })).toHaveAccessibleName(/Can't use this PC/); });
    await waitFor(() => { expect(within(d).getByRole("button", { name: /^About/ })).toHaveAccessibleName(/Core 1\.4\.2/); });
  });

  it("open their panel in place; picking one replaces it", async () => {
    const { c } = core();
    const { history } = open("/home?sheet=you", c);
    const d = await sheet();
    const you = await within(d).findByRole("region", { name: "You" });
    for (const name of ["Brain", "Team", "Morning briefing", "Routines"]) expect(within(you).getByRole("button", { name: new RegExp(`^${name}`) })).toBeInTheDocument();
    for (const name of ["Names", "Look", "Voice", "Quiet hours", "Notifications", "Lock"]) expect(within(you).getByRole("region", { name })).toBeInTheDocument();
    fireEvent.click(within(d).getByRole("button", { name: /^Connected/ }));
    const connected = await within(d).findByRole("region", { name: "Connected" });
    for (const name of ["Accounts", "Pair a phone", "Devices", "Browser extension", "Phone calls", "Folders"]) expect(within(connected).getByRole("button", { name: new RegExp(`^${name}`) })).toBeInTheDocument();
    expect(within(d).queryByRole("region", { name: "You" })).toBeNull();
    expect(history.location.search).toMatch(/sheet=connected/);
    expect(within(d).getByRole("button", { name: /^Connected/ })).toHaveAttribute("aria-current", "true");
  });

  it("About shows Core's version", async () => {
    const { c } = core();
    open("/home?sheet=about", c);
    const about = await within(await sheet()).findByRole("region", { name: "About" });
    await within(about).findByText(/1\.4\.2/);
  });
});

describe("search", () => {
  it("finds rows in any tile, highlights the words, and opens the row's tile with it focused", async () => {
    const { c } = core();
    const { history } = open("/home?sheet=safety", c);
    const d = await sheet();
    const box = within(d).getByRole("searchbox", { name: "Search settings" });
    fireEvent.change(box, { target: { value: "voi" } });
    const hit = await within(d).findByRole("button", { name: /^Voice/ });
    const mark = hit.querySelector("mark");
    expect(mark?.textContent).toBe("Voi");
    fireEvent.click(hit);
    await waitFor(() => { expect(history.location.search).toMatch(/sheet=you/); });
    const you = await within(d).findByRole("region", { name: "You" });
    await waitFor(() => { expect(within(you).getByRole("region", { name: "Voice" })).toHaveFocus(); });
  });

  it("says when nothing matches and offers Ask Cindro", async () => {
    const { c } = core();
    open("/home?sheet=you", c);
    const d = await sheet();
    fireEvent.change(within(d).getByRole("searchbox", { name: "Search settings" }), { target: { value: "zzqx" } });
    expect(await within(d).findByText(/Nothing in Settings matches/)).toBeInTheDocument();
    expect(within(d).getByRole("button", { name: "Ask Cindro instead" })).toBeInTheDocument();
  });

  it("/ jumps to search while the sheet is open", async () => {
    const { c } = core();
    open("/home?sheet=you", c);
    const d = await sheet();
    await within(d).findByRole("region", { name: "You" });
    fireEvent.keyDown(d, { key: "/" });
    expect(within(d).getByRole("searchbox", { name: "Search settings" })).toHaveFocus();
  });
});

describe("Ask Cindro instead", () => {
  it("ends every panel: it closes the sheet and pre-fills Cindro's composer", async () => {
    const { c } = core();
    const { history } = open("/home?sheet=safety", c);
    const d = await sheet();
    const safety = await within(d).findByRole("region", { name: "Safety" });
    fireEvent.click(within(safety).getByRole("button", { name: "Ask Cindro instead" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Cindro" })).toBeNull(); });
    const box = await screen.findByRole("combobox", { name: /Message/ });
    await waitFor(() => { expect(box).toHaveValue("Help me with Safety: "); });
  });

  it("a row asks Cindro about itself", async () => {
    const { c } = core();
    const { history } = open("/home?sheet=you", c);
    const you = await within(await sheet()).findByRole("region", { name: "You" });
    fireEvent.click(within(you).getByRole("button", { name: /^Look over memories/ }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
    const box = await screen.findByRole("combobox", { name: /Message/ });
    await waitFor(() => { expect(box).toHaveValue("Help me with Look over memories: "); });
  });
});

describe("rows that live on Cindro's page (P02)", () => {
  // Brain, Routines and the briefing are set on Cindro's How it works tab; their rows go there.
  it.each([
    ["Brain", "setup:brain", "Brain"],
    ["Routines", "setup:routines", "Routines"],
    ["Morning briefing", "setup:chief", "Chief of staff"],
  ])("%s opens Cindro's How it works with its part focused", async (label, row, part) => {
    const { c } = core();
    const { history } = open("/home?sheet=you", c);
    const you = await within(await sheet()).findByRole("region", { name: "You" });
    fireEvent.click(within(you).getByRole("button", { name: new RegExp(`^${label}`) }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
    expect(new URLSearchParams(history.location.search).get("row")).toBe(row);
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Cindro" })).toBeNull(); });
    expect(await screen.findByRole("tab", { name: "How it works" })).toHaveAttribute("aria-selected", "true");
    await waitFor(() => { expect(screen.getByRole("region", { name: part })).toHaveFocus(); });
  });

  it("search reaches them too: a hit opens You with the row focused, and the row goes there", async () => {
    const { c } = core();
    const { history } = open("/home?sheet=safety", c);
    const d = await sheet();
    fireEvent.change(within(d).getByRole("searchbox", { name: "Search settings" }), { target: { value: "routine" } });
    fireEvent.click(await within(d).findByRole("button", { name: /^Routines/ }));
    const you = await within(d).findByRole("region", { name: "You" });
    const rowButton = within(you).getByRole("button", { name: /^Routines/ });
    await waitFor(() => { expect(rowButton).toHaveFocus(); });
    fireEvent.click(rowButton);
    await waitFor(() => { expect(screen.getByRole("region", { name: "Routines" })).toHaveFocus(); });
    expect(history.location.pathname).toBe("/team/exec");
  });

  it("Team opens the team page", async () => {
    const { c } = core();
    const { history } = open("/home?sheet=you", c);
    const you = await within(await sheet()).findByRole("region", { name: "You" });
    fireEvent.click(within(you).getByRole("button", { name: /^Team/ }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team"); });
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Cindro" })).toBeNull(); });
  });
});

describe("host-only rows (X8)", () => {
  it.each(["phone", "client"] as const)("a %s sees no host-only rows, and one note says why", async (role) => {
    const { c } = core();
    open("/home?sheet=connected", c, role);
    const connected = await within(await sheet()).findByRole("region", { name: "Connected" });
    expect(within(connected).queryByRole("button", { name: /^Browser extension/ })).toBeNull();
    expect(within(connected).getByRole("button", { name: /^Pair a phone/ })).toBeInTheDocument();
    expect(within(connected).getAllByRole("button", { name: "About this device" })).toHaveLength(1);
  });

  it("Core's own computer sees them, with no note", async () => {
    const { c } = core();
    open("/home?sheet=connected", c);
    const connected = await within(await sheet()).findByRole("region", { name: "Connected" });
    expect(within(connected).getByRole("button", { name: /^Browser extension/ })).toBeInTheDocument();
    expect(within(connected).queryByRole("button", { name: "About this device" })).toBeNull();
  });
});

describe("the computer toggle (X5)", () => {
  const AWAIT = { needs_approval: true, pending_approval: true, applied: false, state: "awaiting_authorization", approval_id: "sec_1" };

  it("waits for your fingerprint, then lands on when Core applies it", async () => {
    const t = core({ set: () => AWAIT });
    open("/home?sheet=safety", t.c);
    const safety = await within(await sheet()).findByRole("region", { name: "Safety" });
    const sw = await within(safety).findByRole("switch", { name: "Let Cindro use this computer" });
    await waitFor(() => { expect(sw).toHaveAttribute("aria-checked", "false"); });
    fireEvent.click(sw);
    await waitFor(() => { expect(sw).toHaveAttribute("aria-busy", "true"); });
    expect(within(safety).getByText("Waiting for your fingerprint")).toBeInTheDocument();
    expect(t.c.seen("settings.set")[0]).toEqual({ patch: { let_jarvis_use_computer: true } });
    t.turnOn();
    act(() => { t.c.emit("security.configuration_applied", { approval_id: "sec_1", ok: true, method: "settings.set" }); });
    await waitFor(() => { expect(sw).toHaveAttribute("aria-checked", "true"); });
    expect(sw).not.toHaveAttribute("aria-busy");
  });

  it("a deny lands it back off with Core's words", async () => {
    const t = core({ set: () => AWAIT });
    open("/home?sheet=safety", t.c);
    const safety = await within(await sheet()).findByRole("region", { name: "Safety" });
    const sw = await within(safety).findByRole("switch", { name: "Let Cindro use this computer" });
    fireEvent.click(sw);
    await waitFor(() => { expect(sw).toHaveAttribute("aria-busy", "true"); });
    act(() => { t.c.emit("approval.resolved", { approval_id: "sec_1", decision: "deny" }); });
    await waitFor(() => { expect(sw).toHaveAttribute("aria-checked", "false"); });
    expect(sw).not.toHaveAttribute("aria-busy");
    expect(within(safety).getByRole("status")).toHaveTextContent(/didn't turn on/);
  });

  it("with no independent approver it shows the fix in place", async () => {
    const t = core({ set: () => ({ error: { code: "independent_authorization_required", message: "Set a recovery PIN or enroll your phone before enabling computer use." } }) });
    open("/home?sheet=safety", t.c);
    const safety = await within(await sheet()).findByRole("region", { name: "Safety" });
    fireEvent.click(await within(safety).findByRole("switch", { name: "Let Cindro use this computer" }));
    expect(await within(safety).findByText(/Set a recovery PIN first/)).toBeInTheDocument();
    expect(within(safety).getByRole("switch", { name: "Let Cindro use this computer" })).toHaveAttribute("aria-checked", "false");
  });

  it("turning it off applies at once", async () => {
    const t = core({ computer: true });
    open("/home?sheet=safety", t.c);
    const safety = await within(await sheet()).findByRole("region", { name: "Safety" });
    const sw = await within(safety).findByRole("switch", { name: "Let Cindro use this computer" });
    await waitFor(() => { expect(sw).toHaveAttribute("aria-checked", "true"); });
    fireEvent.click(sw);
    await waitFor(() => { expect(sw).toHaveAttribute("aria-checked", "false"); });
    expect(t.c.seen("settings.set")[0]).toEqual({ patch: { let_jarvis_use_computer: false } });
  });
});

describe("compact", () => {
  it("the sheet is full screen with the tiles and the panel", async () => {
    const { c } = core();
    open("/home?sheet=you", c, "admin", 390);
    const d = await sheet();
    expect(d).toHaveAttribute("data-size", "full");
    expect(await within(d).findByRole("region", { name: "You" })).toBeInTheDocument();
  });
});
