/**
 * S12: Settings live in the Cindro sheet (F09). The four tiles carry live summaries and open their
 * panel in place; search finds rows across tiles and highlights the words; every panel ends with
 * Ask Cindro instead; host-only rows are hidden on a client or a phone with one note; the computer
 * toggle waits for your fingerprint and lands when Core applies it (X5).
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../app";
import type { LinkRole } from "../../protocol/contractA/errors";
import { FakeCore, FakeLink } from "../../protocol/link/FakeLink";
import { memoryStore } from "../../protocol/outbox";
import { setDraft } from "../../services/composer";

type Obj = Record<string, unknown>;

function core(opts: { computer?: boolean; set?: (p: Obj) => unknown; status?: () => unknown; version?: string } = {}) {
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
  c.handle("status.get", opts.status ?? (() => ({ version: "1.4.2", uptime_s: 10 })));
  c.handle("onboarding.get", () => ({ version: 2, phase: "completed", done: true, objectives: { identity: "addressed", preferences: "open", connections: "open", devices: "addressed" } }));
  c.handle("settings.get", () => ({ api_keys_set: {}, let_jarvis_use_computer: computer, ...(opts.version ? { version: opts.version } : {}) }));
  c.handle("session.history", (p) => ({ events: [], session: { id: p.session_id, model: "m", brain: "api", state: "idle" }, last_seq: -1 }));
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

function open(path: string, c: FakeCore, role: LinkRole = "admin", width = 1280, strict = false) {
  setWidth(width);
  class RoleLink extends FakeLink {
    override get role(): LinkRole {
      return role;
    }
  }
  const link = new RoleLink(c, { outbox: memoryStore() });
  const history = createMemoryHistory({ initialEntries: [path] });
  render(strict ? <StrictMode><App link={link} history={history} /></StrictMode> : <App link={link} history={history} />);
  return { history, link };
}

const sheet = () => screen.findByRole("dialog", { name: "Cindro" });

afterEach(() => {
  setWidth(1024);
  vi.useRealTimers();
  // Drafts live as long as the app does; each test starts with Cindro's composer empty.
  setDraft("s_exec", "");
  setDraft("bot:exec", "");
});

describe("the four tiles", () => {
  it("carry live summaries from Core, never made-up values", async () => {
    const { c } = core();
    open("/home?sheet=you", c);
    const d = await sheet();
    await waitFor(() => { expect(within(d).getByRole("button", { name: /^You/ })).toHaveAccessibleName(/Nova/); });
    expect(within(d).getByRole("button", { name: /^You/ })).toHaveAccessibleName(/1 to set up/);
    expect(within(d).getByRole("button", { name: /^Connected/ })).toHaveAccessibleName(/1 to set up/);
    await waitFor(() => { expect(within(d).getByRole("button", { name: /^Safety/ })).toHaveAccessibleName(/Can't use this computer/); });
    await waitFor(() => { expect(within(d).getByRole("button", { name: /^About/ })).toHaveAccessibleName(/Core 1\.4\.2/); });
  });

  it("open their panel in place; picking one replaces it", async () => {
    const { c } = core();
    const { history } = open("/home?sheet=you", c);
    const d = await sheet();
    const you = await within(d).findByRole("region", { name: "You" });
    for (const name of ["Brain", "Team", "Morning briefing", "Routines"]) expect(within(you).getByRole("button", { name: new RegExp(`^${name}`) })).toBeInTheDocument();
    for (const name of ["Names", "Look", "Voice", "Quiet hours", "Notifications"]) expect(within(you).getByRole("region", { name })).toBeInTheDocument();
    expect(within(you).queryByRole("region", { name: "Lock" })).toBeNull();
    fireEvent.click(within(d).getByRole("button", { name: /^Connected/ }));
    const connected = await within(d).findByRole("region", { name: "Connected" });
    // P03–P05: Accounts, Tools & add-ons, Devices, Coding agents, Folders and Remote machines are sections now; Phone calls still asks Cindro.
    for (const name of ["Accounts", "Tools & add-ons", "Devices", "Coding agents", "Folders", "Remote machines"]) expect(within(connected).getByRole("region", { name })).toBeInTheDocument();
    for (const name of ["Phone calls"]) expect(within(connected).getByRole("button", { name: new RegExp(`^${name}`) })).toBeInTheDocument();
    expect(within(d).queryByRole("region", { name: "You" })).toBeNull();
    expect(history.location.search).toMatch(/sheet=connected/);
    expect(within(d).getByRole("button", { name: /^Connected/ })).toHaveAttribute("aria-current", "true");
  });

  it("About shows Core's version", async () => {
    const { c } = core();
    open("/home?sheet=about", c);
    const d = await sheet();
    const about = await within(d).findByRole("region", { name: "About" });
    // P07: on a computer the Updates line carries the version.
    await within(about).findByText("Version 1.4.2");
    await waitFor(() => { expect(within(d).getByRole("button", { name: /^About/ })).toHaveAccessibleName(/Cindro Core 1\.4\.2/); });
  });

  // M3: status.get is not on DeviceServer's list; settings.get carries the version too. A phone
  // has no Updates (P07), so it says the version itself; a client says it on the Updates line.
  it.each([
    ["phone", /Cindro Core 1\.4\.2/],
    ["client", /^Version 1\.4\.2$/],
  ] as const)("About on a %s reads Core's version from its settings", async (role, says) => {
    const { c } = core({ status: () => ({ error: { code: "forbidden", message: "not allowed" } }), version: "1.4.2" });
    open("/home?sheet=about", c, role);
    const about = await within(await sheet()).findByRole("region", { name: "About" });
    await within(about).findByText(says);
  });

  it("About says when it couldn't read Core, with a way to try again", async () => {
    const { c } = core({ status: () => ({ error: { code: "forbidden", message: "not allowed" } }) });
    open("/home?sheet=about", c, "phone");
    const about = await within(await sheet()).findByRole("region", { name: "About" });
    expect(await within(about).findByText("Couldn't read Cindro Core's version.")).toBeInTheDocument();
    expect(within(about).getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("offline, the tiles say so instead of loading forever, and the panel offers a retry", async () => {
    const { c } = core();
    c.refuseKeys();
    open("/home?sheet=safety", c);
    const d = await sheet();
    await waitFor(() => { expect(within(d).getByRole("button", { name: /^Safety/ })).toHaveAccessibleName(/Not connected/); });
    const safety = await within(d).findByRole("region", { name: "Safety" });
    expect(within(safety).getByText("cindro-core isn't reachable")).toBeInTheDocument();
    expect(within(safety).getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });
});

describe("with no Core at all", () => {
  // U-M12: no link is not loading; the sheet says so and offers Connect, never a forever skeleton.
  it("the tiles say Not connected, the panel offers Connect, and the switch is not a skeleton", async () => {
    setWidth(1280);
    const history = createMemoryHistory({ initialEntries: ["/home?sheet=safety"] });
    render(<App link={null} history={history} />);
    const d = await sheet();
    await waitFor(() => { expect(within(d).getByRole("button", { name: /^Safety/ })).toHaveAccessibleName(/Not connected/); });
    const safety = await within(d).findByRole("region", { name: "Safety" });
    expect(within(safety).getByText("cindro-core isn't reachable")).toBeInTheDocument();
    // Both security switches (computer and P01's Lock) say so, neither a skeleton.
    for (const row of ["computer", "lock"]) expect(safety.querySelector(`[data-row='${row}']`)).toHaveTextContent("Not connected");
    // So do P06's four short Safety sections and P07's Vault, which have nothing to read either.
    expect(within(safety).getAllByText("Not connected")).toHaveLength(7);
    expect(safety.querySelector("[data-row='vault']")).toHaveTextContent("Not connected");
    fireEvent.click(within(safety).getByRole("button", { name: "Connect" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/connect"); });
  });

  // P01 x S12 merge: You's sections have no Core to read from either, so they say so too.
  it("You's sections say Not connected, never a skeleton", async () => {
    setWidth(1280);
    const history = createMemoryHistory({ initialEntries: ["/home?sheet=you"] });
    render(<App link={null} history={history} />);
    const you = await within(await sheet()).findByRole("region", { name: "You" });
    for (const name of ["Names", "Look", "Voice", "Quiet hours"]) {
      expect(within(within(you).getByRole("region", { name })).getByText("Not connected")).toBeInTheDocument();
    }
    await new Promise((r) => setTimeout(r, 200));
    expect(within(you).queryByRole("status", { name: "Loading" })).toBeNull();
  });
});

describe("rows", () => {
  // BRIEF §5: a row is not a bare word. It names itself, says Core's state or what it is, and says
  // where pressing it goes.
  // Accounts (P03) and Devices (P04) are sections now, so the open step here is Team's, on You.
  it("each row says what it is, or Core's state: an open step says Set up", async () => {
    const { c } = core();
    c.handle("onboarding.get", () => ({ version: 2, phase: "completed", done: true, objectives: { identity: "addressed", preferences: "open", connections: "addressed", devices: "addressed", team: "open" } }));
    open("/home?sheet=you", c);
    const you = await within(await sheet()).findByRole("region", { name: "You" });
    const team = within(you).getByRole("button", { name: /^Team/ });
    await waitFor(() => { expect(team).toHaveAccessibleName(/Set up/); });
    expect(team).toHaveAttribute("data-tone", "needs");
    const briefing = within(you).getByRole("button", { name: /^Morning briefing/ });
    expect(briefing).not.toHaveAccessibleName(/Set up/);
    expect(briefing).toHaveAccessibleName(/Morning briefing .+/);
  });

  // Brain, Morning briefing and Routines open Cindro's How it works since P02; Phone calls still asks
  // (Pair a phone is part of Devices since P04).
  it("a row that hands off to Cindro says so", async () => {
    const { c } = core();
    open("/home?sheet=connected", c);
    const connected = await within(await sheet()).findByRole("region", { name: "Connected" });
    expect(within(connected).getByRole("button", { name: /^Phone calls/ })).toHaveAccessibleDescription("Opens a chat with Cindro");
  });

  it("a row set on Cindro's page says where it goes (P02)", async () => {
    const { c } = core();
    open("/home?sheet=you", c);
    const you = await within(await sheet()).findByRole("region", { name: "You" });
    expect(within(you).getByRole("button", { name: /^Brain/ })).toHaveAccessibleDescription("Opens Cindro's How it works");
  });

  // BRIEF §3: bots are hired on Team, so the Team row opens it.
  it("the Team row opens Team", async () => {
    const { c } = core();
    const { history } = open("/home?sheet=you", c);
    const you = await within(await sheet()).findByRole("region", { name: "You" });
    const team = within(you).getByRole("button", { name: /^Team/ });
    expect(team).toHaveAccessibleDescription("Opens Team");
    fireEvent.click(team);
    await waitFor(() => { expect(history.location.pathname).toBe("/team"); });
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Cindro" })).toBeNull(); });
  });

  // BRIEF §2 rule 2: a bot's memory lives on its page (S08's Library › Memory).
  it("nothing about one bot's memory sits in the sheet", async () => {
    const { c } = core();
    open("/home?sheet=you", c);
    const you = await within(await sheet()).findByRole("region", { name: "You" });
    expect(within(you).queryByRole("button", { name: /^Things to remember/ })).toBeNull();
    expect(within(you).queryByRole("button", { name: /^Look over memories/ })).toBeNull();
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
    expect(await within(d).findByText("Nothing here matches “zzqx”.")).toBeInTheDocument();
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

describe("search keys and focus", () => {
  const box = (d: HTMLElement) => within(d).getByRole("searchbox", { name: "Search settings" });

  it("typing / in the search box types it; Ctrl+/ does nothing", async () => {
    const { c } = core();
    open("/home?sheet=you", c);
    const d = await sheet();
    await within(d).findByRole("region", { name: "You" });
    expect(fireEvent.keyDown(box(d), { key: "/" })).toBe(true);
    const you = within(d).getByRole("button", { name: /^You/ });
    you.focus();
    expect(fireEvent.keyDown(you, { key: "/", ctrlKey: true })).toBe(true);
    expect(you).toHaveFocus();
  });

  it("/ from a row focuses search", async () => {
    const { c } = core();
    open("/home?sheet=you", c);
    const d = await sheet();
    const you = await within(d).findByRole("region", { name: "You" });
    const brain = within(you).getByRole("button", { name: /^Brain/ });
    brain.focus();
    fireEvent.keyDown(brain, { key: "/" });
    expect(box(d)).toHaveFocus();
  });

  it("while searching, the tiles step aside; the hits are counted, ArrowDown reaches them and Enter picks the first", async () => {
    const { c } = core();
    const { history } = open("/home?sheet=you", c);
    const d = await sheet();
    await within(d).findByRole("region", { name: "You" });
    box(d).focus();
    fireEvent.change(box(d), { target: { value: "phone" } });
    // Pair a phone, Phone calls, and P01's Lock (it asks for your phone).
    await within(d).findByText("3 settings");
    expect(within(d).queryByRole("button", { name: /^Connected/ })).toBeNull();
    fireEvent.keyDown(box(d), { key: "ArrowDown" });
    const first = within(d).getAllByRole("button", { name: / · / })[0];
    expect(first).toHaveFocus();
    box(d).focus();
    fireEvent.keyDown(box(d), { key: "Enter" });
    await waitFor(() => { expect(history.location.search).toMatch(/sheet=connected/); });
  });

  it("Esc in a filled search box clears it; the next Esc closes the sheet and returns focus to the face", async () => {
    const { c } = core();
    open("/home?sheet=you", c);
    const d = await sheet();
    await within(d).findByRole("region", { name: "You" });
    box(d).focus();
    fireEvent.change(box(d), { target: { value: "voi" } });
    fireEvent.keyDown(box(d), { key: "Escape" });
    expect(box(d)).toHaveValue("");
    expect(screen.getByRole("dialog", { name: "Cindro" })).toBeInTheDocument();
    act(() => { fireEvent.keyDown(box(d), { key: "Escape" }); });
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Cindro" })).toBeNull(); });
  });

  // M4: a picked hit's focus is used once.
  it("a later search keeps focus in the search box", async () => {
    const { c } = core();
    open("/home?sheet=you", c);
    const d = await sheet();
    fireEvent.change(box(d), { target: { value: "voi" } });
    fireEvent.click(await within(d).findByRole("button", { name: /^Voice · / }));
    const you = await within(d).findByRole("region", { name: "You" });
    await waitFor(() => { expect(within(you).getByRole("region", { name: "Voice" })).toHaveFocus(); });
    box(d).focus();
    fireEvent.change(box(d), { target: { value: "x" } });
    fireEvent.change(box(d), { target: { value: "" } });
    await within(d).findByRole("region", { name: "You" });
    expect(box(d)).toHaveFocus();
  });

  // M5: the computer row's switch carries its row id.
  it("the computer hit focuses its switch, inside the sheet", async () => {
    const { c } = core();
    open("/home?sheet=you", c);
    const d = await sheet();
    fireEvent.change(box(d), { target: { value: "computer" } });
    fireEvent.click(await within(d).findByRole("button", { name: /^Use of this computer · / }));
    const safety = await within(d).findByRole("region", { name: "Safety" });
    await waitFor(() => { expect(within(safety).getByRole("switch", { name: "Let Cindro use this computer" })).toHaveFocus(); });
  });

  it("a hit in another tile keeps focus inside the sheet all the way", async () => {
    const { c } = core();
    open("/home?sheet=you", c);
    const d = await sheet();
    fireEvent.change(box(d), { target: { value: "folders" } });
    fireEvent.click(await within(d).findByRole("button", { name: /^Folders · / }));
    expect(d.contains(document.activeElement)).toBe(true);
    const connected = await within(d).findByRole("region", { name: "Connected" });
    // P05: Folders is a section now, so the hit lands on its region.
    await waitFor(() => { expect(within(connected).getByRole("region", { name: "Folders" })).toHaveFocus(); });
  });

  it("a hit found by a row's words shows the word that matched", async () => {
    const { c } = core();
    open("/home?sheet=you", c);
    const d = await sheet();
    fireEvent.change(box(d), { target: { value: "gmail" } });
    const hit = await within(d).findByRole("button", { name: /^Accounts · / });
    expect(hit.querySelector("mark")?.textContent).toBe("gmail");
  });
});

describe("keyboard", () => {
  it("arrows move between the tiles in their grid; Home and End; Enter picks; modifiers are left alone", async () => {
    const { c } = core();
    open("/home?sheet=you", c);
    const d = await sheet();
    await within(d).findByRole("region", { name: "You" });
    const tile = (n: RegExp) => within(d).getByRole("button", { name: n });
    tile(/^You/).focus();
    fireEvent.keyDown(tile(/^You/), { key: "ArrowRight" });
    expect(tile(/^Connected/)).toHaveFocus();
    expect(tile(/^You/)).toHaveAttribute("aria-current", "true");
    fireEvent.keyDown(tile(/^Connected/), { key: "ArrowDown" });
    expect(tile(/^About/)).toHaveFocus();
    fireEvent.keyDown(tile(/^About/), { key: "Home" });
    expect(tile(/^You/)).toHaveFocus();
    fireEvent.keyDown(tile(/^You/), { key: "ArrowLeft" });
    expect(tile(/^About/)).toHaveFocus();
    fireEvent.keyDown(tile(/^About/), { key: "End" });
    expect(tile(/^About/)).toHaveFocus();
    fireEvent.keyDown(tile(/^About/), { key: "ArrowUp" });
    expect(tile(/^Connected/)).toHaveFocus();
    expect(fireEvent.keyDown(tile(/^Connected/), { key: "ArrowRight", altKey: true })).toBe(true);
    expect(tile(/^Connected/)).toHaveFocus();
  });

  it("arrows move through a panel's rows", async () => {
    const { c } = core();
    open("/home?sheet=you", c);
    const you = await within(await sheet()).findByRole("region", { name: "You" });
    const brain = within(you).getByRole("button", { name: /^Brain/ });
    brain.focus();
    fireEvent.keyDown(brain, { key: "ArrowDown" });
    expect(within(you).getByRole("button", { name: /^Team/ })).toHaveFocus();
    fireEvent.keyDown(within(you).getByRole("button", { name: /^Team/ }), { key: "ArrowUp" });
    expect(brain).toHaveFocus();
  });

  it("Tab and Shift+Tab stay inside the sheet, through search, tiles, rows and the switch", async () => {
    const { c } = core();
    open("/home?sheet=safety", c);
    const d = await sheet();
    const safety = await within(d).findByRole("region", { name: "Safety" });
    await within(safety).findByRole("switch", { name: "Let Cindro use this computer" });
    const all = [...d.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled])")];
    const last = all.at(-1);
    const first = all[0];
    last?.focus();
    fireEvent.keyDown(last as HTMLElement, { key: "Tab" });
    expect(first).toHaveFocus();
    fireEvent.keyDown(first as HTMLElement, { key: "Tab", shiftKey: true });
    expect(last).toHaveFocus();
    expect(all.some((el) => el.getAttribute("role") === "searchbox" || el.getAttribute("type") === "search")).toBe(true);
  });

  it("Esc from the empty search box closes the sheet and returns focus to the face", async () => {
    const { c } = core();
    open("/home", c);
    const face = await screen.findByRole("button", { name: "Cindro" });
    fireEvent.click(face);
    const d = await sheet();
    const searchBox = within(d).getByRole("searchbox", { name: "Search settings" });
    searchBox.focus();
    act(() => { fireEvent.keyDown(searchBox, { key: "Escape" }); });
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Cindro" })).toBeNull(); });
    await waitFor(() => { expect(face).toHaveFocus(); });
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
    await waitFor(() => { expect(box).toHaveValue("Help me with my Safety settings"); });
  });

  it("a row asks Cindro about itself, in a sentence, with the composer focused", async () => {
    const { c } = core();
    const { history } = open("/home?sheet=connected", c);
    const connected = await within(await sheet()).findByRole("region", { name: "Connected" });
    fireEvent.click(within(connected).getByRole("button", { name: /^Phone calls/ }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
    const box = await screen.findByRole("combobox", { name: /Message/ });
    await waitFor(() => { expect(box).toHaveValue("Help me set up phone calls"); });
    await waitFor(() => { expect(box).toHaveFocus(); });
  });

  // M6: a half-written message stays; the ask goes on a new line.
  it("keeps what you were writing to Cindro", async () => {
    const { c } = core();
    const { history } = open("/team/exec", c);
    const box = await screen.findByRole("combobox", { name: /Message/ });
    fireEvent.change(box, { target: { value: "half a thought" } });
    act(() => { history.push("/team/exec?sheet=safety"); });
    const safety = await within(await sheet()).findByRole("region", { name: "Safety" });
    fireEvent.click(within(safety).getByRole("button", { name: "Ask Cindro instead" }));
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Cindro" })).toBeNull(); });
    const after = await screen.findByRole("combobox", { name: /Message/ });
    await waitFor(() => { expect(after).toHaveValue("half a thought\nHelp me with my Safety settings"); });
  });

  it("before Cindro's chat is known, the words wait for it", async () => {
    const { c } = core();
    c.handle("bots.standing", () => c.defer());
    const { history } = open("/home?sheet=connected", c);
    const connected = await within(await sheet()).findByRole("region", { name: "Connected" });
    fireEvent.click(within(connected).getByRole("button", { name: /^Phone calls/ }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
    act(() => { c.settle("bots.standing", { bot_id: "exec", session_id: "s_exec" }); });
    const box = await screen.findByRole("combobox", { name: /Message/ });
    await waitFor(() => { expect(box).toHaveValue("Help me set up phone calls"); });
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
    // P04: the extension's code lives in Devices (devices.flow.test covers it); the note stays one.
    expect(within(connected).queryByRole("button", { name: /^Browser extension/ })).toBeNull();
    expect(within(connected).getByRole("region", { name: "Devices" })).toBeInTheDocument();
    expect(within(connected).getAllByRole("button", { name: "About this device" })).toHaveLength(1);
  });

  it("Core's own computer sees them, with no note", async () => {
    const { c } = core();
    open("/home?sheet=connected", c);
    const connected = await within(await sheet()).findByRole("region", { name: "Connected" });
    // P04: the extension's code is under Devices › Open (devices.flow.test); here, no note.
    expect(within(connected).getByRole("region", { name: "Devices" })).toBeInTheDocument();
    expect(within(connected).queryByRole("button", { name: "About this device" })).toBeNull();
  });
});

describe("the computer toggle (X5)", () => {
  const AWAIT = { needs_approval: true, pending_approval: true, applied: false, state: "awaiting_authorization", approval_id: "sec_1" };
  // On a phone the switch names Core's computer instead of "this computer" (P06 review fix).
  const SWITCH = /^Let Cindro use /;

  // Safety holds two security switches since P01 (computer, Lock): these tests read the computer's row.
  async function safetyPanel() {
    const panel = await within(await sheet()).findByRole("region", { name: "Safety" });
    const sw = await within(panel).findByRole("switch", { name: SWITCH });
    const safety = sw.closest("li") ?? panel;
    return { safety, sw };
  }

  it("waits for your phone, then lands on when Core applies it", async () => {
    const t = core({ set: () => AWAIT });
    open("/home?sheet=safety", t.c);
    const { safety, sw } = await safetyPanel();
    await waitFor(() => { expect(sw).toHaveAttribute("aria-checked", "false"); });
    fireEvent.click(sw);
    await waitFor(() => { expect(sw).toHaveAttribute("aria-busy", "true"); });
    expect(within(safety).getByText("Waiting for your phone")).toBeInTheDocument();
    expect(t.c.seen("settings.set")[0]).toEqual({ patch: { let_jarvis_use_computer: true } });
    t.turnOn();
    act(() => { t.c.emit("security.configuration_applied", { approval_id: "sec_1", ok: true, method: "settings.set" }); });
    await waitFor(() => { expect(sw).toHaveAttribute("aria-checked", "true"); });
    expect(sw).not.toHaveAttribute("aria-busy");
  });

  it("on a phone it waits for your fingerprint", async () => {
    const t = core({ set: () => AWAIT });
    open("/home?sheet=safety", t.c, "phone");
    const { safety, sw } = await safetyPanel();
    await waitFor(() => { expect(sw).toHaveAttribute("aria-checked", "false"); });
    fireEvent.click(sw);
    expect(await within(safety).findByText("Waiting for your fingerprint")).toBeInTheDocument();
  });

  it("the Safety tile says it is waiting too", async () => {
    const t = core({ set: () => AWAIT });
    open("/home?sheet=safety", t.c);
    const d = await sheet();
    const { sw } = await safetyPanel();
    await waitFor(() => { expect(sw).toHaveAttribute("aria-checked", "false"); });
    fireEvent.click(sw);
    await waitFor(() => { expect(within(d).getByRole("button", { name: /^Safety/ })).toHaveAccessibleName(/Waiting for your OK/); });
  });

  it("a deny lands it back off with plain words, not as a failure", async () => {
    const t = core({ set: () => AWAIT });
    open("/home?sheet=safety", t.c);
    const { safety, sw } = await safetyPanel();
    await waitFor(() => { expect(sw).toHaveAttribute("aria-checked", "false"); });
    fireEvent.click(sw);
    await waitFor(() => { expect(sw).toHaveAttribute("aria-busy", "true"); });
    act(() => { t.c.emit("approval.resolved", { approval_id: "sec_1", decision: "deny" }); });
    await waitFor(() => { expect(sw).toHaveAttribute("aria-checked", "false"); });
    expect(sw).not.toHaveAttribute("aria-busy");
    const note = within(safety).getByRole("status");
    expect(note).toHaveTextContent("It didn't turn on.");
    expect(note).toHaveTextContent("You said no.");
    expect(note).toHaveAttribute("data-tone", "quiet");
  });

  it("a wait that runs out lands it back off, and offers to ask again", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: 5_000_000 });
    const t = core({ set: () => AWAIT });
    open("/home?sheet=safety", t.c);
    const { safety, sw } = await safetyPanel();
    await waitFor(() => { expect(sw).toHaveAttribute("aria-checked", "false"); });
    fireEvent.click(sw);
    act(() => { t.c.emit("approval.requested", { approval_id: "sec_1", session_id: "", kind: "security-configuration", question: "Confirm a change to Security & Permissions", options: ["Allow", "Deny"], created_at: 1_000, expires_at: 301_000 }); });
    await waitFor(() => { expect(sw).toHaveAttribute("aria-busy", "true"); });
    vi.setSystemTime(5_000_000 + 300_500);
    await waitFor(() => { expect(sw).not.toHaveAttribute("aria-busy"); });
    expect(sw).toHaveAttribute("aria-checked", "false");
    expect(within(safety).getByRole("status")).toHaveTextContent("The ask ran out.");
    fireEvent.click(within(safety).getByRole("button", { name: "Ask again" }));
    await waitFor(() => { expect(t.c.seen("settings.set")).toHaveLength(2); });
    vi.useRealTimers();
  });

  it("Core's own refusal shows its words on their own line", async () => {
    const t = core({ set: () => AWAIT });
    open("/home?sheet=safety", t.c);
    const { safety, sw } = await safetyPanel();
    await waitFor(() => { expect(sw).toHaveAttribute("aria-checked", "false"); });
    fireEvent.click(sw);
    await waitFor(() => { expect(sw).toHaveAttribute("aria-busy", "true"); });
    act(() => { t.c.emit("security.configuration_applied", { approval_id: "sec_1", ok: false, method: "settings.set", error: "The security configuration or requesting device changed. Submit the change again." }); });
    await waitFor(() => { expect(sw).not.toHaveAttribute("aria-busy"); });
    const note = within(safety).getByRole("status");
    expect(note).toHaveTextContent("It didn't turn on.");
    expect(note).toHaveTextContent("The security configuration or requesting device changed. Submit the change again.");
    expect(note.textContent).not.toMatch(/\.\./);
    expect(note).toHaveAttribute("data-tone", "failed");
  });

  // B2: a phone gets no security.configuration_applied (DeviceServer forwards it to clients only).
  it("on a phone, an allow lands it on once Core reads the new value", async () => {
    const t = core({ set: () => AWAIT });
    open("/home?sheet=safety", t.c, "phone");
    const { sw } = await safetyPanel();
    await waitFor(() => { expect(sw).toHaveAttribute("aria-checked", "false"); });
    fireEvent.click(sw);
    await waitFor(() => { expect(sw).toHaveAttribute("aria-busy", "true"); });
    t.turnOn();
    act(() => { t.c.emit("approval.resolved", { approval_id: "sec_1", decision: "allow", by_device: "device:p" }); });
    await waitFor(() => { expect(sw).not.toHaveAttribute("aria-busy"); });
    expect(sw).toHaveAttribute("aria-checked", "true");
  });

  it("after a reconnect that missed the event, Core's value lands it", async () => {
    const t = core({ set: () => AWAIT });
    const { link } = open("/home?sheet=safety", t.c);
    const { sw } = await safetyPanel();
    await waitFor(() => { expect(sw).toHaveAttribute("aria-checked", "false"); });
    fireEvent.click(sw);
    await waitFor(() => { expect(sw).toHaveAttribute("aria-busy", "true"); });
    act(() => { t.c.drop(); });
    t.turnOn();
    await act(async () => { await link.retryNow(); });
    await waitFor(() => { expect(sw).not.toHaveAttribute("aria-busy"); });
    expect(sw).toHaveAttribute("aria-checked", "true");
  });

  it("after a reconnect, Core's receipt of a failed apply lands it back off with Core's words", async () => {
    const t = core({ set: () => AWAIT });
    t.c.handle("approval.status", (p) => ({ approval_id: p.approval_id, state: "allow", action_state: "failed", action_result: { approval_id: p.approval_id, method: "settings.set", ok: false, error: "Could not persist the host security boundary." } }));
    const { link } = open("/home?sheet=safety", t.c);
    const { safety, sw } = await safetyPanel();
    await waitFor(() => { expect(sw).toHaveAttribute("aria-checked", "false"); });
    fireEvent.click(sw);
    await waitFor(() => { expect(sw).toHaveAttribute("aria-busy", "true"); });
    act(() => { t.c.drop(); });
    await act(async () => { await link.retryNow(); });
    await waitFor(() => { expect(sw).not.toHaveAttribute("aria-busy"); });
    expect(t.c.seen("approval.status")).toEqual([{ approval_id: "sec_1" }]);
    expect(sw).toHaveAttribute("aria-checked", "false");
    expect(within(safety).getByRole("status")).toHaveTextContent("Could not persist the host security boundary.");
  });

  it("a phone never asks approval.status (Core doesn't let it)", async () => {
    const t = core({ set: () => AWAIT });
    const { link } = open("/home?sheet=safety", t.c, "phone");
    const { sw } = await safetyPanel();
    await waitFor(() => { expect(sw).toHaveAttribute("aria-checked", "false"); });
    fireEvent.click(sw);
    await waitFor(() => { expect(sw).toHaveAttribute("aria-busy", "true"); });
    act(() => { t.c.drop(); });
    await act(async () => { await link.retryNow(); });
    await waitFor(() => { expect(t.c.seen("settings.get").length).toBeGreaterThan(1); });
    expect(t.c.seen("approval.status")).toEqual([]);
  });

  // M1: the wait lives in the store, not in the row.
  it("the wait survives switching tiles and closing the sheet", async () => {
    const t = core({ set: () => AWAIT });
    const { history } = open("/home?sheet=safety", t.c);
    const d = await sheet();
    const first = await safetyPanel();
    await waitFor(() => { expect(first.sw).toHaveAttribute("aria-checked", "false"); });
    fireEvent.click(first.sw);
    await waitFor(() => { expect(first.sw).toHaveAttribute("aria-busy", "true"); });
    fireEvent.click(within(d).getByRole("button", { name: /^You/ }));
    await within(d).findByRole("region", { name: "You" });
    fireEvent.click(within(d).getByRole("button", { name: /^Safety/ }));
    const again = await safetyPanel();
    expect(again.sw).toHaveAttribute("aria-busy", "true");
    act(() => { history.push("/home"); });
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Cindro" })).toBeNull(); });
    act(() => { history.push("/home?sheet=safety"); });
    const reopened = await safetyPanel();
    expect(reopened.sw).toHaveAttribute("aria-busy", "true");
    fireEvent.click(reopened.sw);
    expect(t.c.seen("settings.set")).toHaveLength(1);
  });

  // M2: a second press before Core answers sends nothing.
  it("a double press sends one change", async () => {
    const t = core({ set: () => t.c.defer() });
    open("/home?sheet=safety", t.c);
    const { sw } = await safetyPanel();
    await waitFor(() => { expect(sw).toHaveAttribute("aria-checked", "false"); });
    fireEvent.click(sw);
    fireEvent.click(sw);
    await waitFor(() => { expect(sw).toHaveAttribute("aria-busy", "true"); });
    expect(t.c.seen("settings.set")).toHaveLength(1);
    act(() => { t.c.settle("settings.set", AWAIT); });
    await waitFor(() => { expect(screen.getByText("Waiting for your phone")).toBeInTheDocument(); });
    expect(t.c.seen("settings.set")).toHaveLength(1);
  });

  it("under StrictMode one press is one change", async () => {
    const t = core({ set: () => AWAIT });
    open("/home?sheet=safety", t.c, "admin", 1280, true);
    const { sw } = await safetyPanel();
    await waitFor(() => { expect(sw).toHaveAttribute("aria-checked", "false"); });
    fireEvent.click(sw);
    await waitFor(() => { expect(sw).toHaveAttribute("aria-busy", "true"); });
    expect(t.c.seen("settings.set")).toHaveLength(1);
  });

  it("with no independent approver, a recovery PIN set in place turns it on", async () => {
    let held = false;
    const t = core({
      set: () => (held ? AWAIT : { error: { code: "independent_authorization_required", message: "Set a recovery PIN or enroll your phone before enabling computer use." } }),
    });
    t.c.handle("recovery_pin.set", () => { held = true; return {}; });
    t.c.handle("approval.respond", () => ({}));
    open("/home?sheet=safety", t.c);
    const { safety, sw } = await safetyPanel();
    await waitFor(() => { expect(sw).toHaveAttribute("aria-checked", "false"); });
    fireEvent.click(sw);
    expect(await within(safety).findByText("Set a recovery PIN first, so you can OK this from here.")).toBeInTheDocument();
    expect(sw).toHaveAttribute("aria-checked", "false");
    fireEvent.click(within(safety).getByRole("button", { name: "Set a recovery PIN" }));
    const pin = within(safety).getByLabelText("New recovery PIN");
    const again = within(safety).getByLabelText("The same PIN again");
    const save = within(safety).getByRole("button", { name: "Save and turn on" });
    expect(save).toBeDisabled();
    fireEvent.change(pin, { target: { value: "482913" } });
    fireEvent.change(again, { target: { value: "482913" } });
    await waitFor(() => { expect(save).toBeEnabled(); });
    fireEvent.click(save);
    await waitFor(() => { expect(t.c.seen("approval.respond")).toHaveLength(1); });
    expect(t.c.seen("recovery_pin.set")[0]).toEqual({ pin: "482913" });
    expect(t.c.seen("settings.set")).toHaveLength(2);
    expect(t.c.seen("approval.respond")[0]).toMatchObject({ approval_id: "sec_1", decision: "allow", recovery_pin: "482913" });
    expect(document.body.innerHTML).not.toContain("482913");
    t.turnOn();
    act(() => { t.c.emit("security.configuration_applied", { approval_id: "sec_1", ok: true, method: "settings.set" }); });
    await waitFor(() => { expect(sw).toHaveAttribute("aria-checked", "true"); });
  });

  it.each([
    ["too_many_pending", "Too many changes are waiting for your OK. Answer those first."],
    ["approval_unavailable", "Couldn't save the ask for your OK. Try again."],
    ["forbidden", "This app needs Cindro's admin key"],
    ["timeout", "Cindro Core didn't answer"],
  ])("%s shows plain words and leaves it off", async (code, words) => {
    const t = core({ set: () => ({ error: { code, message: "settings.set got no answer in 30000 ms" } }) });
    open("/home?sheet=safety", t.c);
    const { safety, sw } = await safetyPanel();
    await waitFor(() => { expect(sw).toHaveAttribute("aria-checked", "false"); });
    fireEvent.click(sw);
    await waitFor(() => { expect(within(safety).getByRole("status")).toHaveTextContent(words); });
    expect(within(safety).getByRole("status").textContent).not.toMatch(/settings\.set|ms$/);
    expect(sw).toHaveAttribute("aria-checked", "false");
  });

  it("turning it off applies at once, and the tile follows", async () => {
    const t = core({ computer: true });
    open("/home?sheet=safety", t.c);
    const d = await sheet();
    const { sw } = await safetyPanel();
    await waitFor(() => { expect(sw).toHaveAttribute("aria-checked", "true"); });
    await waitFor(() => { expect(within(d).getByRole("button", { name: /^Safety/ })).toHaveAccessibleName(/Can use this computer/); });
    fireEvent.click(sw);
    await waitFor(() => { expect(sw).toHaveAttribute("aria-checked", "false"); });
    expect(t.c.seen("settings.set")[0]).toEqual({ patch: { let_jarvis_use_computer: false } });
    await waitFor(() => { expect(within(d).getByRole("button", { name: /^Safety/ })).toHaveAccessibleName(/Can't use this computer/); });
  });

  it("its label is part of the switch's hit area", async () => {
    const t = core({ set: () => AWAIT });
    open("/home?sheet=safety", t.c);
    const { safety, sw } = await safetyPanel();
    await waitFor(() => { expect(sw).toHaveAttribute("aria-checked", "false"); });
    fireEvent.click(within(safety).getByText(SWITCH));
    await waitFor(() => { expect(t.c.seen("settings.set")).toHaveLength(1); });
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
