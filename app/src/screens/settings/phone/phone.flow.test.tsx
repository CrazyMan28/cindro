/**
 * P09: Settings › Connected › Phone calls. One section that opens short, with folds: Set up
 * calling (the checklist with the Mistral key box in it), Who answers, Phone number (Twilio and
 * verified numbers), Screening, Texts, Call voice and Phone permissions. Core's own step words
 * ("Settings › API keys") never show; secrets go once, in a secure call.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clipboard, openConnected, roleLink, type Obj } from "../../../../tests/unit/harness/connectedCore";
import { CALL_SETTINGS, CONFIG, LINES, phoneCore, phoneServer, POLICY, setupState, STEP_IDS } from "../../../../tests/unit/harness/phoneCore";
import { held } from "../../../../tests/unit/harness/safetyCore";
import { App } from "../../../app";
import { type FakeCore, FakeLink } from "../../../protocol/link/FakeLink";
import { memoryStore } from "../../../protocol/outbox";
import type { Services } from "../../../services/services";

/** Every set of services the app makes, so a test can look inside its query cache and store. */
const made = vi.hoisted(() => ({ services: [] as unknown[] }));
vi.mock("../../../services/services", async (load) => {
  const real = await load<typeof import("../../../services/services")>();
  return {
    ...real,
    createServices: (...a: Parameters<typeof real.createServices>) => {
      const s = real.createServices(...a);
      made.services.push(s);
      return s;
    },
  };
});

/** What the app kept: its query cache and its store, as text. */
function kept(): string {
  const s = made.services.at(-1) as Services | undefined;
  if (!s) throw new Error("no services made");
  return JSON.stringify(s.query.getQueryCache().getAll().map((q) => q.state.data)) + JSON.stringify(s.app.getState());
}

const region = (root: HTMLElement, name: string) => within(root).findByRole("region", { name });

async function open(root: HTMLElement, name: string) {
  const r = await region(root, name);
  fireEvent.click(await within(r).findByRole("button", { name: `Open ${name}` }));
  return r;
}

/** Opens Connected, then Phone calls, then one of its folds. */
async function phoneFold(name: string, c: FakeCore = phoneCore(), link?: FakeLink) {
  const t = await openConnected(c, link);
  const phone = await open(t.panel, "Phone calls");
  const fold = await open(phone, name);
  return { ...t, phone, fold };
}

const http = (c: FakeCore) => c.seen("phone.http").map((p) => `${String(p.method)} ${String(p.path)}`);

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
});

const ALL = [...STEP_IDS];
const statusReads = (c: FakeCore) => c.seen("phone.setup").filter((p) => p.action === "status").length;
const TWILIO_SAVED = { ...CONFIG, twilio: { ...CONFIG.twilio, has_account_sid: true, has_auth_token: true, from_number: "+15550001111", public_base_url: "https://calls.example.com", configured: true } };

describe("Phone calls (P09) opens short", () => {
  it("is one line in Connected; open, it shows its folds, each one line", async () => {
    const { panel } = await openConnected(phoneCore());
    const phone = await region(panel, "Phone calls");
    expect(await within(phone).findByText("Not set up yet · 2 of 6")).toBeInTheDocument();
    fireEvent.click(within(phone).getByRole("button", { name: "Open Phone calls" }));
    for (const [name, line] of [
      ["Set up calling", "2 of 6 steps done"],
      ["Who answers", "Bots answer · 2 lines"],
      ["Phone number", "Not connected"],
      ["Screening", "Unknown callers are screened first"],
      ["Texts", "Off"],
      ["Call voice", "Each line's voice"],
      ["Phone permissions", "6 permissions"],
    ] as const) {
      const r = await region(phone, name);
      expect(await within(r).findByText(line)).toBeInTheDocument();
      expect(within(r).getByRole("button", { name: `Open ${name}` })).toHaveAttribute("aria-expanded", "false");
    }
  });

  it("the phone has no Set up calling or Phone number: Core keeps them on computers", async () => {
    const c = phoneCore();
    const { panel } = await openConnected(c, roleLink(c, "phone"));
    const phone = await open(panel, "Phone calls");
    expect(await within(phone).findByText("Set up calling on your computer.")).toBeInTheDocument();
    for (const name of ["Who answers", "Screening", "Phone permissions"]) expect(await region(phone, name)).toBeInTheDocument();
    expect(within(phone).queryByRole("region", { name: "Set up calling" })).toBeNull();
    expect(within(phone).queryByRole("region", { name: "Phone number" })).toBeNull();
    expect(c.seen("phone.setup")).toEqual([]);
    expect(c.seen("phone.config")).toEqual([]);
    expect(c.seen("phone.twilio_caller_ids_list")).toEqual([]);
  });

  it("search finds it by \"twilio\" and focuses the section", async () => {
    const { panel } = await openConnected(phoneCore());
    const d = screen.getByRole("dialog", { name: "Cindro" });
    fireEvent.change(within(d).getByRole("searchbox", { name: "Search settings" }), { target: { value: "twilio" } });
    fireEvent.click(await within(d).findByRole("button", { name: /^Phone calls/ }));
    const phone = await region(panel, "Phone calls");
    expect(phone).toHaveAttribute("data-row", "calls");
    await waitFor(() => { expect(phone).toHaveFocus(); });
  });

  it("a remote computer that isn't Core's has no Set up calling or Phone number either", async () => {
    const c = phoneCore();
    const { panel } = await openConnected(c, roleLink(c, "client"));
    const phone = await open(panel, "Phone calls");
    expect(await within(phone).findByText("Set up calling on Core's computer.")).toBeInTheDocument();
    expect(await region(phone, "Who answers")).toBeInTheDocument();
    expect(within(phone).queryByRole("region", { name: "Set up calling" })).toBeNull();
    expect(within(phone).queryByRole("region", { name: "Phone number" })).toBeNull();
    expect(c.seen("phone.setup")).toEqual([]);
    expect(c.seen("phone.config")).toEqual([]);
    expect(c.seen("phone.twilio_caller_ids_list")).toEqual([]);
  });

  it("Core refusing the setup read still opens: the line says why, and the other folds work", async () => {
    const c = phoneCore();
    c.handle("phone.setup", () => ({ error: { code: "forbidden", message: "Only admin may read /home/sam/.config/jarvis/phone.env" } }));
    const { panel } = await openConnected(c);
    const phone = await region(panel, "Phone calls");
    expect(await within(phone).findByText("Only Core's computer can do that.")).toBeInTheDocument();
    fireEvent.click(within(phone).getByRole("button", { name: "Open Phone calls" }));
    const who = await open(phone, "Who answers");
    expect(await within(who).findByRole("switch", { name: "Bots answer calls" })).toBeInTheDocument();
    expect(phone.textContent).not.toMatch(/phone\.env|Still loading/);
  });

  it("on the phone, a refused who-answers read says why instead of loading for ever", async () => {
    const c = phoneCore();
    c.handle("phone.calls.settings", () => ({ error: { code: "phone_unavailable", message: "x" } }));
    const { panel } = await openConnected(c, roleLink(c, "phone"));
    const phone = await region(panel, "Phone calls");
    expect(await within(phone).findByText("That bot is already on a call.")).toBeInTheDocument();
    fireEvent.click(within(phone).getByRole("button", { name: "Open Phone calls" }));
    expect(await region(phone, "Screening")).toBeInTheDocument();
  });

  it("opening a fold brings it into view, so closing the one above never throws it off the page", async () => {
    const into = vi.fn();
    Object.defineProperty(Element.prototype, "scrollIntoView", { value: into, configurable: true, writable: true });
    const { phone } = await phoneFold("Set up calling");
    into.mockClear();
    const who = await open(phone, "Who answers");
    await waitFor(() => { expect(into).toHaveBeenCalled(); });
    expect(into.mock.contexts.at(-1)).toBe(who);
  });
});

describe("Set up calling", () => {
  it("words every step itself: never Core's place names or shell lines", async () => {
    const { fold } = await phoneFold("Set up calling");
    const steps = await within(fold).findByRole("list", { name: "Steps" });
    const items = within(steps).getAllByRole("listitem").map((li) => li.textContent);
    expect(items).toHaveLength(6);
    expect(items[0]).toMatch(/Mistral key for speech.*Not yet/);
    expect(items[1]).toMatch(/Node\.js.*Done/);
    expect(items[2]).toMatch(/phone server.*Done/i);
    expect(fold.textContent).not.toMatch(/Settings ›|API keys|Core label|systemctl|phone\.env/);
  });

  it("the key box is in the checklist: the key goes once, in a secure call, and the field clears", async () => {
    const c = phoneCore();
    const { fold, link } = await phoneFold("Set up calling", c);
    const call = vi.spyOn(link, "call");
    const field = await within(fold).findByLabelText("Mistral key");
    expect(field).toHaveAttribute("type", "password");
    fireEvent.change(field, { target: { value: "mk-secret-123" } });
    fireEvent.click(within(fold).getByRole("button", { name: "Save key" }));
    await waitFor(() => { expect(c.seen("settings.set")).toHaveLength(1); });
    expect(c.seen("settings.set")[0]).toMatchObject({ patch: { api_keys: { mistral: "mk-secret-123" } } });
    expect(call).toHaveBeenCalledWith("settings.set", expect.anything(), expect.objectContaining({ secure: true }));
    await waitFor(() => { expect(within(fold).getAllByRole("listitem")[0]?.textContent).toMatch(/Done/); });
    expect(document.body.innerHTML).not.toContain("mk-secret-123");
    expect(JSON.stringify(localStorage)).not.toContain("mk-secret-123");
    expect(kept()).not.toContain("mk-secret-123");
    expect(c.seen("voice.config")).toEqual([]);
  });

  it("the server step can't be fixed from here: it says how, with Copy", async () => {
    const c = phoneCore();
    c.handle("phone.setup", () => ({ ready: false, configured: false, steps: [{ id: "mistral", ok: true }, { id: "node", ok: true }, { id: "server", ok: false }], bots: [] }));
    const write = clipboard();
    const { fold } = await phoneFold("Set up calling", c);
    expect(await within(fold).findByText("cd phone/server && npm ci && npm run build")).toBeInTheDocument();
    fireEvent.click(within(fold).getByRole("button", { name: "Copy the build command" }));
    expect(write).toHaveBeenCalledWith("cd phone/server && npm ci && npm run build");
  });

  it("Set up calling applies, with the other-devices switch; the checklist then says Ready", async () => {
    const c = phoneCore();
    c.handle("settings.set", () => ({ ok: true }));
    const { fold, phone } = await phoneFold("Set up calling", c);
    const other = await within(fold).findByRole("switch", { name: "Let my other devices call in" });
    expect(other).toHaveAttribute("aria-checked", "false");
    fireEvent.click(other);
    fireEvent.click(within(fold).getByRole("button", { name: "Set up calling" }));
    await waitFor(() => { expect(c.seen("phone.setup").filter((p) => p.action === "apply")).toEqual([{ action: "apply", expose_tailnet: true }]); });
    expect(await within(fold).findByText("Ready")).toBeInTheDocument();
    expect(phone.textContent).not.toMatch(/restarted|phone\.env/);
  });

  it("no key yet: Set up calling says to add the key here", async () => {
    const c = phoneCore();
    c.handle("phone.setup", (p) => (p.action === "apply" ? { error: { code: "mistral_key_missing", message: "Add a Mistral API key in Settings › API keys first." } } : { ready: false, steps: [{ id: "mistral", ok: false }], bots: [] }));
    const { fold } = await phoneFold("Set up calling", c);
    expect(await within(fold).findByText("Add your Mistral key first.")).toBeInTheDocument();
    fireEvent.click(await within(fold).findByRole("button", { name: "Set up calling" }));
    expect(await within(fold).findByText("Add your Mistral key above first.")).toBeInTheDocument();
    await waitFor(() => { expect(within(fold).getByLabelText("Mistral key")).toHaveFocus(); });
    expect(within(fold).getByRole("button", { name: "Set up calling" })).toHaveTextContent("Set up calling");
    expect(fold.textContent).not.toMatch(/Settings ›|Setting up…/);
  });

  it("running it again says the other-devices switch starts off", async () => {
    const c = phoneCore();
    c.handle("phone.setup", () => setupState(["mistral", "node", "server", "env"]));
    const { fold } = await phoneFold("Set up calling", c);
    expect(await within(fold).findByText("Setting up again turns this off unless you switch it on.")).toBeInTheDocument();
  });

  it("the build command shows in full and copies from inside its box", async () => {
    const c = phoneCore();
    c.handle("phone.setup", () => ({ ready: false, steps: [{ id: "server", ok: false }], bots: [] }));
    const { fold } = await phoneFold("Set up calling", c);
    const cmd = await within(fold).findByText("cd phone/server && npm ci && npm run build");
    expect(within(cmd.parentElement as HTMLElement).getByRole("button", { name: "Copy the build command" })).toBeInTheDocument();
  });

  it("a held setup waits for your OK", async () => {
    const c = phoneCore();
    c.handle("phone.setup", (p) => (p.action === "apply" ? held("ap_setup") : { ready: false, steps: [{ id: "env", ok: false }], bots: [] }));
    const { fold } = await phoneFold("Set up calling", c);
    fireEvent.click(await within(fold).findByRole("button", { name: "Set up calling" }));
    expect(await within(fold).findByText(/Waiting for your OK/)).toBeInTheDocument();
  });
});

describe("Set up calling reads again every 5 s once it applies, until ready, for at most 60 s", () => {
  async function ready(c: FakeCore) {
    const { fold } = await phoneFold("Set up calling", c);
    const run = await within(fold).findByRole("button", { name: "Set up calling" });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    return { fold, run };
  }

  it("polls while the server starts, and stops once ready", async () => {
    const c = phoneCore();
    let done = false;
    c.handle("phone.setup", (p) => (p.action === "apply" ? { restarted: true } : setupState(done ? ALL : ["mistral", "node", "server", "env"])));
    const { fold, run } = await ready(c);
    fireEvent.click(run);
    await waitFor(() => { expect(c.seen("phone.setup").some((p) => p.action === "apply")).toBe(true); });
    expect(within(fold).getByRole("button", { name: "Set up calling" })).toHaveTextContent("Setting up…");
    const at = statusReads(c);
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    await waitFor(() => { expect(statusReads(c)).toBeGreaterThan(at); });
    done = true;
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect((await within(fold).findAllByText("Ready")).length).toBeGreaterThan(0);
    const after = statusReads(c);
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect(statusReads(c)).toBe(after);
  });

  it("a refusal neither looks busy nor polls", async () => {
    const c = phoneCore();
    c.handle("phone.setup", (p) => (p.action === "apply" ? { error: { code: "write_error", message: "/home/sam/.config/jarvis/phone.env: denied" } } : setupState(["mistral", "node", "server"])));
    const { fold, run } = await ready(c);
    fireEvent.click(run);
    expect(await within(fold).findByText("Couldn't change that. Try again.")).toBeInTheDocument();
    expect(within(fold).getByRole("button", { name: "Set up calling" })).toHaveTextContent("Set up calling");
    const at = statusReads(c);
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(statusReads(c)).toBe(at);
    expect(fold.textContent).not.toMatch(/Setting up…|phone\.env/);
  });

  it("gives up after 60 s and says it didn't finish", async () => {
    const c = phoneCore();
    c.handle("phone.setup", (p) => (p.action === "apply" ? { restarted: true } : setupState(["mistral", "node", "server", "env"])));
    const { fold, run } = await ready(c);
    fireEvent.click(run);
    await waitFor(() => { expect(c.seen("phone.setup").some((p) => p.action === "apply")).toBe(true); });
    for (let i = 0; i < 13; i++) await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(await within(fold).findByText("Calling didn't finish setting up. Check the steps above, then try again.")).toBeInTheDocument();
    expect(within(fold).getByRole("button", { name: "Set up calling" })).toHaveTextContent("Set up calling");
    const at = statusReads(c);
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect(statusReads(c)).toBe(at);
  });

  it("a held setup only starts watching once your OK applies it", async () => {
    const c = phoneCore();
    c.handle("phone.setup", (p) => (p.action === "apply" ? held("ap_setup") : setupState(["mistral", "node", "server", "env"])));
    const { fold, run } = await ready(c);
    fireEvent.click(run);
    expect(await within(fold).findByText(/Waiting for your OK/)).toBeInTheDocument();
    const at = statusReads(c);
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(statusReads(c)).toBe(at);
    act(() => { c.emit("security.configuration_applied", { approval_id: "ap_setup", method: "phone.setup", ok: true, error: "" }); });
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    await waitFor(() => { expect(statusReads(c)).toBeGreaterThanOrEqual(at + 2); });
  });
});

describe("Core holds a read for your OK (its computer was once open to bots)", () => {
  it("the section says it's waiting, not 0 of 0, and doesn't ask again on its own", async () => {
    const c = phoneCore();
    c.handle("phone.setup", () => held("ap_read"));
    c.handle("phone.config", () => held("ap_cfg"));
    const { panel } = await openConnected(c);
    const phone = await region(panel, "Phone calls");
    expect(await within(phone).findByText("Waiting for your OK to read these settings")).toBeInTheDocument();
    expect(phone.textContent).not.toMatch(/0 of 0/);
    fireEvent.click(within(phone).getByRole("button", { name: "Open Phone calls" }));
    const number = await region(phone, "Phone number");
    expect(await within(number).findByText("Waiting for your OK to read these settings")).toBeInTheDocument();
    expect(number.textContent).not.toMatch(/Not connected/);
    const setup = await open(phone, "Set up calling");
    expect(await within(setup).findByRole("button", { name: "Read again" })).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 50));
    expect(c.seen("phone.setup")).toHaveLength(1);
    expect(c.seen("phone.config")).toHaveLength(1);
  });

  it("Test says Core is waiting, not that the server is down", async () => {
    const c = phoneCore();
    c.handle("phone.config", (p) => (p.action === "test" ? held("ap_test") : CONFIG));
    const { fold } = await phoneFold("Phone number", c);
    fireEvent.click(await within(fold).findByRole("button", { name: "Test the phone server" }));
    expect(await within(fold).findByText("Waiting for your OK to read these settings")).toBeInTheDocument();
    expect(fold.textContent).not.toMatch(/isn't answering/);
  });
});

describe("Who answers", () => {
  it("shows your line, each bot's line, and whether it's ready", async () => {
    const { fold } = await phoneFold("Who answers");
    expect(await within(fold).findByText("Bots ring you on line 100")).toBeInTheDocument();
    const list = await within(fold).findByRole("list", { name: "Bot lines" });
    const items = within(list).getAllByRole("listitem").map((li) => li.textContent);
    expect(items[0]).toMatch(/Cindro.*Line 101.*Ready/);
    expect(items[1]).toMatch(/Scout.*Line 2000.*Not connected/);
    expect(within(fold).getByText(/at most 3 an hour/)).toBeInTheDocument();
    expect(within(fold).getByText(/critical/)).toBeInTheDocument();
    expect(within(fold).getByText(/Make calls/)).toBeInTheDocument();
  });

  it("the words beside a switch turn it too", async () => {
    const c = phoneCore();
    const { fold } = await phoneFold("Who answers", c);
    const sw = await within(fold).findByRole("switch", { name: "Bots answer calls" });
    fireEvent.click(within(fold).getByText("Bots answer calls"));
    expect(sw).toHaveAttribute("aria-checked", "false");
  });

  it("a quick off-then-on keeps the last place while Core answers", async () => {
    const c = phoneCore();
    const { fold } = await phoneFold("Who answers", c);
    const sw = await within(fold).findByRole("switch", { name: "Bots answer calls" });
    c.handle("phone.calls.settings", (p) => (p.action === "set" ? c.defer() : CALL_SETTINGS));
    fireEvent.click(sw);
    fireEvent.click(sw);
    expect(sw).toHaveAttribute("aria-checked", "true");
    await act(async () => { c.settle("phone.calls.settings", { ...CALL_SETTINGS, answer_calls: false }); await Promise.resolve(); });
    expect(sw).toHaveAttribute("aria-checked", "true");
    await act(async () => { c.settle("phone.calls.settings", { ...CALL_SETTINGS, answer_calls: true }); await Promise.resolve(); });
    expect(sw).toHaveAttribute("aria-checked", "true");
  });

  it("Bots answer calls turns off at once and says so to Core", async () => {
    const c = phoneCore();
    const { fold } = await phoneFold("Who answers", c);
    const sw = await within(fold).findByRole("switch", { name: "Bots answer calls" });
    expect(sw).toHaveAttribute("aria-checked", "true");
    fireEvent.click(sw);
    expect(sw).toHaveAttribute("aria-checked", "false");
    await waitFor(() => { expect(c.seen("phone.calls.settings")).toContainEqual({ action: "set", answer_calls: false }); });
  });

  it("a line's switch sends that bot; a refusal flips it back and says why", async () => {
    const c = phoneCore();
    c.handle("phone.calls.settings", (p) => (p.action === "set" ? c.defer() : CALL_SETTINGS));
    const { fold } = await phoneFold("Who answers", c);
    const sw = await within(fold).findByRole("switch", { name: "Scout's line" });
    fireEvent.click(sw);
    await waitFor(() => { expect(c.seen("phone.calls.settings")).toContainEqual({ action: "set", bot_id: "scout", enabled: false }); });
    expect(sw).toHaveAttribute("aria-checked", "false");
    act(() => { c.settle("phone.calls.settings", { error: { code: "write_error", message: "/home/sam/.config/jarvis/phone-calls.json: denied" } }); });
    expect(await within(fold).findByRole("alert")).toHaveTextContent("Couldn't change that. Try again.");
    expect(sw).toHaveAttribute("aria-checked", "true");
    expect(fold.textContent).not.toMatch(/phone-calls\.json/);
  });

  it("turning off a line that's on a call says it hangs up first", async () => {
    const c = phoneCore();
    c.handle("phone.calls.list", () => ({ live: [{ call_id: "k1", bot_id: "exec", state: "active" }], recent: [], bots: [], reachable: true }));
    const { fold } = await phoneFold("Who answers", c);
    fireEvent.click(await within(fold).findByRole("switch", { name: "Cindro's line" }));
    expect(await within(fold).findByText("Cindro is on a call. Turning its line off hangs up.")).toBeInTheDocument();
    expect(c.seen("phone.calls.settings").filter((p) => p.action === "set")).toEqual([]);
    fireEvent.click(within(fold).getByRole("button", { name: "Turn off and hang up" }));
    await waitFor(() => { expect(c.seen("phone.calls.settings")).toContainEqual({ action: "set", bot_id: "exec", enabled: false }); });
  });

  it("reads again when Core says the settings changed", async () => {
    const c = phoneCore();
    const { fold } = await phoneFold("Who answers", c);
    await within(fold).findByRole("switch", { name: "Bots answer calls" });
    const before = c.seen("phone.calls.settings").length;
    act(() => { c.emit("phone.calls.settings.changed", { ...CALL_SETTINGS, answer_calls: false }); });
    await waitFor(() => { expect(c.seen("phone.calls.settings").length).toBeGreaterThan(before); });
  });
});

describe("Phone number", () => {
  it("Twilio's ID and token come from two hidden fields, once, in one secure call", async () => {
    const c = phoneCore();
    const { fold, link } = await phoneFold("Phone number", c);
    const call = vi.spyOn(link, "call");
    const sid = await within(fold).findByLabelText("Account SID");
    const token = within(fold).getByLabelText("Auth token");
    expect(sid).toHaveAttribute("type", "password");
    expect(token).toHaveAttribute("type", "password");
    fireEvent.change(sid, { target: { value: "AC-secret-sid" } });
    fireEvent.change(token, { target: { value: "tok-secret-1" } });
    fireEvent.change(within(fold).getByLabelText("Your Twilio number"), { target: { value: "+15550001111" } });
    fireEvent.change(within(fold).getByLabelText("Public address"), { target: { value: "https://calls.example.com" } });
    fireEvent.click(within(fold).getByRole("button", { name: "Save Twilio" }));
    await waitFor(() => { expect(c.seen("phone.config").filter((p) => p.action === "set")).toHaveLength(1); });
    expect(c.seen("phone.config").find((p) => p.action === "set")).toEqual({
      action: "set",
      patch: { twilio_account_sid: "AC-secret-sid", twilio_auth_token: "tok-secret-1", twilio_from_number: "+15550001111", twilio_public_base_url: "https://calls.example.com" },
    });
    expect(call).toHaveBeenCalledWith("phone.config", expect.objectContaining({ action: "set" }), expect.objectContaining({ secure: true }));
    await waitFor(() => { expect(within(fold).getByLabelText<HTMLInputElement>("Account SID").value).toBe(""); });
    for (const secret of ["AC-secret-sid", "tok-secret-1"]) {
      expect(document.body.innerHTML).not.toContain(secret);
      expect(JSON.stringify(localStorage)).not.toContain(secret);
      expect(kept()).not.toContain(secret);
    }
    expect(fold.textContent).not.toMatch(/phone\.env/);
  });

  it("once Twilio is saved it folds to one line with Change; saving only a new token keeps the number and address", async () => {
    const c = phoneCore();
    c.handle("phone.config", (p) => (p.action === "get" ? TWILIO_SAVED : { ok: true, restarted: true }));
    const { fold } = await phoneFold("Phone number", c);
    expect(await within(fold).findByText("+15550001111 · https://calls.example.com")).toBeInTheDocument();
    expect(within(fold).queryByLabelText("Account SID")).toBeNull();
    expect(within(fold).queryByRole("button", { name: "Save Twilio" })).toBeNull();
    fireEvent.click(within(fold).getByRole("button", { name: "Change Twilio" }));
    expect(within(fold).getByLabelText("Your Twilio number")).toHaveValue("+15550001111");
    fireEvent.change(within(fold).getByLabelText("Auth token"), { target: { value: "tok-new" } });
    fireEvent.click(within(fold).getByRole("button", { name: "Save Twilio" }));
    await waitFor(() => { expect(c.seen("phone.config").filter((p) => p.action === "set")).toHaveLength(1); });
    expect(c.seen("phone.config").find((p) => p.action === "set")).toEqual({ action: "set", patch: { twilio_auth_token: "tok-new" } });
  });

  it("a held config read keeps the Twilio form away, so nothing saved can be cleared", async () => {
    const c = phoneCore();
    c.handle("phone.config", () => held("ap_cfg"));
    const { fold } = await phoneFold("Phone number", c);
    expect(await within(fold).findByText("Waiting for your OK to read these settings")).toBeInTheDocument();
    expect(within(fold).queryByRole("button", { name: "Save Twilio" })).toBeNull();
  });

  it("Test says how it went in words", async () => {
    const c = phoneCore();
    const { fold } = await phoneFold("Phone number", c);
    fireEvent.click(await within(fold).findByRole("button", { name: "Test the phone server" }));
    expect(await within(fold).findByText("The phone server answers. Twilio isn't set up yet.")).toBeInTheDocument();
    expect(c.seen("phone.config")).toContainEqual({ action: "test" });
  });

  it("lists verified numbers without Twilio's ids; adding one shows the code only on the page", async () => {
    const c = phoneCore();
    const { fold } = await phoneFold("Phone number", c);
    const list = await within(fold).findByRole("list", { name: "Verified numbers" });
    expect(list.textContent).toMatch(/Sam's cell.*\+15551234567/);
    expect(fold.textContent).not.toMatch(/PN0123/);
    fireEvent.click(within(fold).getByRole("button", { name: "Add a number" }));
    fireEvent.change(within(fold).getByLabelText("Number to verify"), { target: { value: "+15557654321" } });
    fireEvent.change(within(fold).getByLabelText("Name for it"), { target: { value: "Office" } });
    fireEvent.click(within(fold).getByRole("button", { name: "Call me to verify" }));
    expect(await within(fold).findByText("Twilio is calling +15557654321. When asked, enter:")).toBeInTheDocument();
    expect(within(fold).getByText("482913")).toBeInTheDocument();
    expect(c.seen("phone.twilio_verify_start")).toEqual([{ phone_number: "+15557654321", friendly_name: "Office" }]);
    expect(JSON.stringify(localStorage)).not.toContain("482913");
    expect(kept()).not.toContain("482913");
    fireEvent.click(within(fold).getByRole("button", { name: "Check" }));
    expect(await within(fold).findByText("+15557654321 is verified.")).toBeInTheDocument();
    expect(c.seen("phone.twilio_verify_status")).toEqual([{ phone_number: "+15557654321" }]);
  });

  it("verify takes only a whole number, with its country code", async () => {
    const c = phoneCore();
    const { fold } = await phoneFold("Phone number", c);
    fireEvent.click(await within(fold).findByRole("button", { name: "Add a number" }));
    fireEvent.change(within(fold).getByLabelText("Number to verify"), { target: { value: "12" } });
    const go = within(fold).getByRole("button", { name: "Call me to verify" });
    expect(go).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(go);
    expect(c.seen("phone.twilio_verify_start")).toEqual([]);
    expect(within(fold).getByText("Include the country code, like +1 555 123 4567.")).toBeInTheDocument();
  });

  it("a failed Check keeps the code and Check", async () => {
    const c = phoneCore();
    c.handle("phone.twilio_verify_status", () => ({ error: { code: "twilio_error", message: "HTTP 500 from api.twilio.com" } }));
    const { fold } = await phoneFold("Phone number", c);
    fireEvent.click(await within(fold).findByRole("button", { name: "Add a number" }));
    fireEvent.change(within(fold).getByLabelText("Number to verify"), { target: { value: "+15557654321" } });
    fireEvent.click(within(fold).getByRole("button", { name: "Call me to verify" }));
    fireEvent.click(await within(fold).findByRole("button", { name: "Check" }));
    expect(await within(fold).findByText("Twilio said no. Check the number and try again.")).toBeInTheDocument();
    expect(within(fold).getByText("482913")).toBeInTheDocument();
    expect(within(fold).getByRole("button", { name: "Check" })).toBeInTheDocument();
  });

  it("which line answers your number is the phone server's own setting: live, no restart", async () => {
    const c = phoneCore();
    const { fold } = await phoneFold("Phone number", c);
    const pick = await within(fold).findByRole("combobox", { name: "Answers your number" });
    await waitFor(() => { expect(pick).toHaveValue("101"); });
    expect(within(pick).getByRole("option", { name: "Line 101 · Cindro" })).toBeInTheDocument();
    fireEvent.change(pick, { target: { value: "2000" } });
    await waitFor(() => { expect(c.seen("phone.http")).toContainEqual({ method: "POST", path: "/api/screening", body: { inbound_extension: "2000" } }); });
    expect(c.seen("phone.config").filter((p) => p.action === "set")).toEqual([]);
  });

  it("a line Core has no bot for shows Pick a line, and the first line can still be picked", async () => {
    const c = phoneCore();
    const server = phoneServer();
    c.handle("phone.http", (p) => (p.path === "/api/screening" && p.method === "GET" ? { status: 200, data: { transport: "twilio", inbound_extension: "999" } } : server(p)));
    const { fold } = await phoneFold("Phone number", c);
    const pick = await within(fold).findByRole("combobox", { name: "Answers your number" });
    await waitFor(() => { expect(pick).toHaveValue(""); });
    expect(within(pick).getByRole("option", { name: "Pick a line" })).toBeInTheDocument();
    fireEvent.change(pick, { target: { value: "101" } });
    await waitFor(() => { expect(c.seen("phone.http")).toContainEqual({ method: "POST", path: "/api/screening", body: { inbound_extension: "101" } }); });
  });
});

describe("Screening", () => {
  it("unknown callers: a choice saved as the answer_calls permission", async () => {
    const c = phoneCore();
    const { fold } = await phoneFold("Screening", c);
    const group = await within(fold).findByRole("radiogroup", { name: "Unknown callers" });
    expect(within(fold).getByText("Unknown callers")).toBeInTheDocument();
    expect(within(group).getByRole("radio", { name: "Screen them first" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(within(group).getByRole("radio", { name: "Only numbers I allowed" }));
    await waitFor(() => { expect(c.seen("phone.policy.set")).toEqual([{ id: "answer_calls", value: "allowed_only" }]); });
  });

  it("the relay puck is under More", async () => {
    const c = phoneCore();
    const { fold } = await phoneFold("Screening", c);
    expect(within(fold).queryByRole("radiogroup", { name: "Screen calls through" })).toBeNull();
    fireEvent.click(await within(fold).findByRole("button", { name: "More" }));
    expect(within(fold).getByRole("button", { name: "Less" })).toHaveAttribute("aria-expanded", "true");
    const group = await within(fold).findByRole("radiogroup", { name: "Screen calls through" });
    expect(within(fold).getByText("Screen calls through")).toBeInTheDocument();
    expect(within(group).getByRole("radio", { name: "The phone line" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(within(group).getByRole("radio", { name: "The relay puck" }));
    await waitFor(() => { expect(c.seen("phone.http")).toContainEqual({ method: "POST", path: "/api/screening", body: { transport: "relay" } }); });
  });
});

describe("Texts", () => {
  it("a bot answers texts: turn on, pick its line", async () => {
    const c = phoneCore();
    const { fold } = await phoneFold("Texts", c);
    const sw = await within(fold).findByRole("switch", { name: "A bot answers texts" });
    expect(sw).toHaveAttribute("aria-checked", "false");
    fireEvent.click(sw);
    await waitFor(() => { expect(c.seen("phone.http")).toContainEqual({ method: "POST", path: "/api/sms-agent", body: { enabled: true } }); });
    const pick = await within(fold).findByRole("combobox", { name: "Answers texts" });
    fireEvent.change(pick, { target: { value: "2000" } });
    await waitFor(() => { expect(c.seen("phone.http")).toContainEqual({ method: "POST", path: "/api/sms-agent", body: { extension: "2000" } }); });
    expect(within(fold).getByText("Texts from your own phone's SIM are set in the phone app.")).toBeInTheDocument();
  });

  it("a bot Core hasn't named answers by its line", async () => {
    const c = phoneCore();
    const server = phoneServer();
    c.handle("phone.calls.settings", () => ({ ...CALL_SETTINGS, bots: [{ ...LINES[0], name: "" }, LINES[1]] }));
    c.handle("phone.http", (p) => (p.path === "/api/sms-agent" && p.method === "GET" ? { status: 200, data: { enabled: true, extension: "101" } } : server(p)));
    const { phone } = await phoneFold("Texts", c);
    expect(await within(await region(phone, "Texts")).findByText("Line 101 answers texts")).toBeInTheDocument();
  });
});

describe("Call voice", () => {
  it("each line picks a voice and a speed; there's no sample to play", async () => {
    const c = phoneCore();
    const { fold } = await phoneFold("Call voice", c);
    const voice = await within(fold).findByRole("combobox", { name: "Cindro's call voice" });
    await waitFor(() => { expect(voice).toHaveValue("piper:amy"); });
    fireEvent.change(voice, { target: { value: "piper:ryan" } });
    await waitFor(() => { expect(c.seen("phone.http")).toContainEqual({ method: "PUT", path: "/api/extensions/101/voice", body: { voiceId: "piper:ryan" } }); });
    expect(within(fold).getAllByText("Voice").length).toBeGreaterThan(0);
    expect(within(fold).getAllByText("Speed").length).toBeGreaterThan(0);
    const speed = within(fold).getByRole("radiogroup", { name: "Cindro's speed" });
    fireEvent.click(within(speed).getByRole("radio", { name: "Slower" }));
    await waitFor(() => { expect(c.seen("phone.http")).toContainEqual({ method: "PUT", path: "/api/extensions/101/voice", body: { speed: 0.85 } }); });
    expect(within(fold).queryByRole("button", { name: /Play/ })).toBeNull();
  });

  it("a line the app can't address says so instead of doing nothing", async () => {
    const c = phoneCore();
    c.handle("phone.calls.settings", () => ({ ...CALL_SETTINGS, bots: [{ ...LINES[0], extension: "7b" }] }));
    const { fold } = await phoneFold("Call voice", c);
    const speed = await within(fold).findByRole("radiogroup", { name: "Cindro's speed" });
    fireEvent.click(within(speed).getByRole("radio", { name: "Faster" }));
    expect(await within(fold).findByRole("alert")).toHaveTextContent("Couldn't change that. Try again.");
    expect(http(c).some((p) => p.includes("7b"))).toBe(false);
  });

  it("only the phone server paths the app may use are ever asked for", async () => {
    const c = phoneCore();
    const { phone } = await phoneFold("Call voice", c);
    await open(phone, "Texts");
    await open(phone, "Screening");
    await waitFor(() => { expect(http(c).length).toBeGreaterThan(2); });
    for (const p of http(c)) expect(p).toMatch(/^(GET|POST|PUT) \/api\/(screening|sms-agent|voices|extensions\/\d+\/voice)$/);
  });
});

describe("Phone permissions", () => {
  it("lists Core's permissions in its order, in the app's words, each with its name in sight; unknown callers are Screening's", async () => {
    const { fold } = await phoneFold("Phone permissions");
    const list = await within(fold).findByRole("list", { name: "Phone permissions" });
    const groups = within(list).getAllByRole("radiogroup");
    const names = ["Send texts", "Make calls", "Spend money", "Use memory", "Use the computer on a call", "Open files"];
    expect(groups).toHaveLength(names.length);
    names.forEach((name, i) => { expect(within(list).getByRole("radiogroup", { name })).toBe(groups[i]); });
    for (const [i, name] of ["Send texts", "Make calls", "Spend money"].entries()) expect(within(within(list).getAllByRole("listitem")[i] as HTMLElement).getByText(name)).toBeInTheDocument();
    const texts = within(list).getByRole("radiogroup", { name: "Send texts" });
    expect(within(texts).getByRole("radio", { name: "Ask" })).toHaveAttribute("aria-checked", "true");
  });

  it("arrow keys move between choices without saving; a press saves", async () => {
    const c = phoneCore();
    const { fold } = await phoneFold("Phone permissions", c);
    const group = await within(fold).findByRole("radiogroup", { name: "Spend money" });
    const ask = within(group).getByRole("radio", { name: "Ask" });
    ask.focus();
    fireEvent.keyDown(ask, { key: "ArrowLeft" });
    expect(within(group).getByRole("radio", { name: "Allow" })).toHaveFocus();
    expect(c.seen("phone.policy.set")).toEqual([]);
    fireEvent.click(within(group).getByRole("radio", { name: "Allow" }));
    await waitFor(() => { expect(c.seen("phone.policy.set")).toEqual([{ id: "spend_money", value: "allow" }]); });
  });

  it("a choice is saved, read again, and may wait for your OK", async () => {
    const c = phoneCore();
    c.handle("phone.policy.set", () => held("ap_pol"));
    const { fold } = await phoneFold("Phone permissions", c);
    const group = await within(fold).findByRole("radiogroup", { name: "Spend money" });
    fireEvent.click(within(group).getByRole("radio", { name: "Deny" }));
    await waitFor(() => { expect(c.seen("phone.policy.set")).toEqual([{ id: "spend_money", value: "deny" }]); });
    const row = within(fold).getByRole("radiogroup", { name: "Spend money" }).closest("li") as HTMLElement;
    expect(await within(row).findByText(/Waiting for your OK/)).toBeInTheDocument();
  });

  it("a held change that fails after your OK is worded by the app, never by Core", async () => {
    const c = phoneCore();
    c.handle("phone.policy.set", () => held("ap_pol"));
    const { fold } = await phoneFold("Phone permissions", c);
    const group = await within(fold).findByRole("radiogroup", { name: "Spend money" });
    fireEvent.click(within(group).getByRole("radio", { name: "Deny" }));
    expect(await within(fold).findByText(/Waiting for your OK/)).toBeInTheDocument();
    act(() => { c.emit("security.configuration_applied", { approval_id: "ap_pol", method: "phone.policy.set", ok: false, error: "write failed: /home/sam/.config/jarvis/phone-policy.json" }); });
    expect(await within(fold).findByText("Couldn't change that. Try again.")).toBeInTheDocument();
    expect(fold.textContent).not.toMatch(/phone-policy\.json|write failed/);
  });

  it("an OK whose apply fails is worded by the app too", async () => {
    const c = phoneCore();
    c.handle("phone.setup", (p) => (p.action === "apply" ? held("ap_s") : setupState(["mistral", "node", "server"])));
    const { fold } = await phoneFold("Set up calling", c);
    fireEvent.click(await within(fold).findByRole("button", { name: "Set up calling" }));
    expect(await within(fold).findByText(/Waiting for your OK/)).toBeInTheDocument();
    act(() => { c.emit("approval.resolved", { approval_id: "ap_s", decision: "allow_once", apply_error: "Add a Mistral API key in Settings › API keys first." }); });
    expect(await within(fold).findByText("Couldn't change that. Try again.")).toBeInTheDocument();
    expect(fold.textContent).not.toMatch(/Settings ›|API keys/);
  });

  it("on the phone, a permission asks for a fingerprint first; a no sends nothing", async () => {
    const c = phoneCore();
    const confirm = vi.fn(() => Promise.resolve(false));
    const link = roleLink(c, "phone", { caps: new Map([["phone.policy.set", "biometric"], ["phone.policy.reset", "biometric"]]), confirm });
    const { fold } = await phoneFold("Phone permissions", c, link);
    const group = await within(fold).findByRole("radiogroup", { name: "Spend money" });
    fireEvent.click(within(group).getByRole("radio", { name: "Deny" }));
    await waitFor(() => { expect(confirm).toHaveBeenCalledTimes(1); });
    expect(await within(fold).findByText("Not changed: your fingerprint wasn't confirmed.")).toBeInTheDocument();
    fireEvent.click(within(fold).getByRole("button", { name: "Reset to defaults" }));
    fireEvent.click(within(fold).getByRole("button", { name: "Reset" }));
    await waitFor(() => { expect(confirm).toHaveBeenCalledTimes(2); });
    expect(c.seen("phone.policy.set")).toEqual([]);
    expect(c.seen("phone.policy.reset")).toEqual([]);
  });

  it("Reset to defaults asks first, then resets and reads again", async () => {
    const c = phoneCore();
    const { fold } = await phoneFold("Phone permissions", c);
    fireEvent.click(await within(fold).findByRole("button", { name: "Reset to defaults" }));
    expect(c.seen("phone.policy.reset")).toEqual([]);
    expect(within(fold).getByText("This will: put every phone permission back to how it started.")).toBeInTheDocument();
    const lists = c.seen("phone.policy.list").length;
    fireEvent.click(within(fold).getByRole("button", { name: "Reset" }));
    await waitFor(() => { expect(c.seen("phone.policy.reset")).toEqual([{}]); });
    await waitFor(() => { expect(c.seen("phone.policy.list").length).toBeGreaterThan(lists); });
  });

  it("a Core label the app doesn't know is shown as Core says it", async () => {
    const c = phoneCore();
    c.handle("phone.policy.list", () => ({ ...POLICY, capabilities: [...POLICY.capabilities, { id: "new_thing", label: "Book rides", value: "ask", default: "ask", choices: ["allow", "ask"], choiceLabels: [{ value: "allow", label: "Allow" }, { value: "ask", label: "Ask" }] }] }));
    const { fold } = await phoneFold("Phone permissions", c);
    expect(await within(fold).findByRole("radiogroup", { name: "Book rides" })).toBeInTheDocument();
  });
});

describe("lines that aren't there yet", () => {
  it("a bot without a line says so", async () => {
    const c = phoneCore();
    c.handle("phone.calls.settings", () => ({ ...CALL_SETTINGS, bots: [LINES[0], { ...LINES[1], extension: "" }] }));
    const { fold } = await phoneFold("Who answers", c);
    const list = await within(fold).findByRole("list", { name: "Bot lines" });
    expect(within(list).getAllByRole("listitem")[1]?.textContent).toMatch(/Scout.*No line yet.*Gets a line when calling is set up/);
    expect(within(fold).queryByRole("switch", { name: "Scout's line" })).toBeNull();
  });

  it("no bot has a line yet: Who answers and Call voice say so, with the way to fix it", async () => {
    const c = phoneCore();
    c.handle("phone.calls.settings", () => ({ ...CALL_SETTINGS, bots: [] }));
    const { phone, fold } = await phoneFold("Who answers", c);
    expect(await within(fold).findByText("No bot has a line yet. Set up calling gives each bot one.")).toBeInTheDocument();
    fireEvent.click(within(fold).getByRole("button", { name: "Set up calling" }));
    const setup = await region(phone, "Set up calling");
    expect(within(setup).getByRole("button", { name: "Close Set up calling" })).toHaveAttribute("aria-expanded", "true");
    const voice = await open(phone, "Call voice");
    expect(await within(voice).findByText("No bot has a line yet. Set up calling gives each bot one.")).toBeInTheDocument();
  });

  it("Texts and Call voice say to set up calling when the phone server isn't there", async () => {
    const c = phoneCore();
    c.handle("phone.http", (): Obj => ({ error: { code: "phone_not_configured", message: "phone.env has no AGENT_TOKEN" } }));
    const { phone } = await phoneFold("Texts", c);
    const texts = await region(phone, "Texts");
    expect(await within(texts).findAllByText("Set up calling first.")).toHaveLength(1);
    expect(within(texts).getByText("Not set up yet")).toBeInTheDocument();
    expect(phone.textContent).not.toMatch(/AGENT_TOKEN|phone\.env/);
    fireEvent.click(within(texts).getByRole("button", { name: "Set up calling" }));
    expect(within(await region(phone, "Set up calling")).getByRole("button", { name: "Close Set up calling" })).toBeInTheDocument();
  });

  it("after setting up, the phone server's own settings are read again", async () => {
    const c = phoneCore();
    c.handle("phone.http", (): Obj => ({ error: { code: "phone_not_configured", message: "phone.env has no AGENT_TOKEN" } }));
    const { phone } = await phoneFold("Set up calling", c);
    const texts = await region(phone, "Texts");
    expect(await within(texts).findByText("Not set up yet")).toBeInTheDocument();
    c.handle("phone.http", phoneServer());
    const setup = await region(phone, "Set up calling");
    fireEvent.click(within(setup).getByRole("button", { name: "Set up calling" }));
    expect(await within(texts).findByText("Off")).toBeInTheDocument();
  });

  it("Core's onboarding.changed reads who answers again (bots joining their lines)", async () => {
    const c = phoneCore();
    const { fold } = await phoneFold("Who answers", c);
    await within(fold).findByRole("switch", { name: "Bots answer calls" });
    const before = c.seen("phone.calls.settings").length;
    act(() => { c.emit("onboarding.changed", {}); });
    await waitFor(() => { expect(c.seen("phone.calls.settings").length).toBeGreaterThan(before); });
  });
});

describe("the Turn on phone calls card (CallsCard)", () => {
  const CARD = { id: "c9", kind: "calls", status: "pending", revision: 1 };
  const ROW = { seq: 0, ts: 1, ev: { kind: "chat_card", card_id: "c9", card_type: "setup_review", card: { kind: "calls" } } };

  async function inChat(c: FakeCore, link: FakeLink = new FakeLink(c, { outbox: memoryStore() })) {
    c.handle("onboarding.get", () => ({ version: 2, phase: "completed", done: true, objectives: {}, cards: { c9: CARD }, card_order: ["c9"] }));
    c.handle("session.history", (p) => ({ events: p.session_id === "s_exec" ? [ROW] : [], session: { id: p.session_id, model: "m", brain: "api", state: "idle" }, last_seq: 0 }));
    c.handle("onboarding.card", () => ({ version: 2, phase: "completed", done: true, objectives: {}, cards: { c9: { ...CARD, status: "applied", revision: 2 } }, card_order: ["c9"] }));
    render(createElement(App, { link, history: createMemoryHistory({ initialEntries: ["/team/exec"] }) }));
    return { card: await screen.findByRole("region", { name: "Turn on phone calls" }), link };
  }

  it("carries the key box; never sends you to Settings", async () => {
    const c = phoneCore();
    const { card } = await inChat(c);
    expect(await within(card).findByLabelText("Mistral key")).toHaveAttribute("type", "password");
    expect(card.textContent).not.toMatch(/Settings|API keys/);
  });

  it("shows how far it got and only the step that needs you; the rest wait behind Show steps", async () => {
    const c = phoneCore();
    const { card } = await inChat(c);
    expect(await within(card).findByText("2 of 6 ready")).toBeInTheDocument();
    expect(within(card).getByLabelText("Mistral key")).toBeInTheDocument();
    expect(within(card).queryByRole("list", { name: "Steps" })).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "Show steps" }));
    expect(within(within(card).getByRole("list", { name: "Steps" })).getAllByRole("listitem")).toHaveLength(6);
  });

  it("once ready: one line that says so, and only Done", async () => {
    const c = phoneCore();
    c.handle("phone.setup", () => setupState(ALL));
    const { card } = await inChat(c);
    expect(await within(card).findByText("Calling is ready. Bots answer on their own lines.")).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Done" })).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: "Later" })).toBeNull();
    expect(within(card).queryByRole("button", { name: "Set up calling" })).toBeNull();
  });

  it("on the phone it says to set up calling on the computer, and never asks Core to", async () => {
    const c = phoneCore();
    const { card } = await inChat(c, roleLink(c, "phone"));
    expect(await within(card).findByText("Set up calling on your computer.")).toBeInTheDocument();
    expect(within(card).queryByLabelText("Mistral key")).toBeNull();
    expect(within(card).queryByRole("button", { name: "Set up calling" })).toBeNull();
    expect(within(card).getByRole("button", { name: "Later" })).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 50));
    expect(c.seen("phone.setup")).toEqual([]);
  });

  it("Set up calling works in the card; once ready, Done records it", async () => {
    const c = phoneCore();
    const { card } = await inChat(c);
    fireEvent.click(await within(card).findByRole("button", { name: "Set up calling" }));
    await waitFor(() => { expect(c.seen("phone.setup").some((p) => p.action === "apply")).toBe(true); });
    fireEvent.click(await within(card).findByRole("button", { name: "Done" }));
    await waitFor(() => { expect(c.seen("onboarding.card")[0]).toEqual({ card_id: "c9", action: "apply", changes: {}, card_revision: 1 }); });
  });

  it("Later puts it away", async () => {
    const c = phoneCore();
    const { card } = await inChat(c);
    fireEvent.click(await within(card).findByRole("button", { name: "Later" }));
    await waitFor(() => { expect(c.seen("onboarding.card")[0]).toMatchObject({ card_id: "c9", action: "dismiss" }); });
  });
});
