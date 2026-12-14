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
    for (const name of ["Names", "Brain", "Voice", "Team", "Morning briefing", "Routines"]) expect(within(you).getByRole("button", { name: new RegExp(`^${name}`) })).toBeInTheDocument();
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
    await waitFor(() => { expect(within(you).getByRole("button", { name: /^Voice/ })).toHaveFocus(); });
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
    fireEvent.click(within(you).getByRole("button", { name: /^Voice/ }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
    const box = await screen.findByRole("combobox", { name: /Message/ });
    await waitFor(() => { expect(box).toHaveValue("Help me with Voice: "); });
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
  const SWITCH = "Let Cindro use this computer";

  async function safetyPanel() {
    const safety = await within(await sheet()).findByRole("region", { name: "Safety" });
    const sw = await within(safety).findByRole("switch", { name: SWITCH });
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
