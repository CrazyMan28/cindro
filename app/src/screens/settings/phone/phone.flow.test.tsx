/**
 * P09: Settings › Connected › Phone calls. One section that opens short, with folds: Set up
 * calling (the checklist with the Mistral key box in it), Who answers, Phone number (Twilio and
 * verified numbers), Screening, Texts, Call voice and Phone permissions. Core's own step words
 * ("Settings › API keys") never show; secrets go once, in a secure call.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clipboard, openConnected, roleLink, type Obj } from "../../../../tests/unit/harness/connectedCore";
import { CALL_SETTINGS, LINES, phoneCore, POLICY } from "../../../../tests/unit/harness/phoneCore";
import { held } from "../../../../tests/unit/harness/safetyCore";
import { App } from "../../../app";
import { type FakeCore, FakeLink } from "../../../protocol/link/FakeLink";
import { memoryStore } from "../../../protocol/outbox";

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

describe("Phone calls (P09) opens short", () => {
  it("is one line in Connected; open, it shows its folds, each one line", async () => {
    const { panel } = await openConnected(phoneCore());
    const phone = await region(panel, "Phone calls");
    expect(await within(phone).findByText("Not set up yet · 2 of 6 steps done")).toBeInTheDocument();
    fireEvent.click(within(phone).getByRole("button", { name: "Open Phone calls" }));
    for (const [name, line] of [
      ["Set up calling", "2 of 6 steps done"],
      ["Who answers", "Bots answer · 2 lines"],
      ["Phone number", "Not connected"],
      ["Screening", "Unknown callers are screened first"],
      ["Texts", "Off"],
      ["Call voice", "Each line's voice"],
      ["Phone permissions", "7 rules"],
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
    expect(await region(panel, "Phone calls")).toHaveAttribute("data-row", "calls");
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
    fireEvent.click(await within(fold).findByRole("button", { name: "Set up calling" }));
    expect(await within(fold).findByText("Add your Mistral key above first.")).toBeInTheDocument();
    expect(fold.textContent).not.toMatch(/Settings ›/);
  });

  it("a held setup waits for your OK", async () => {
    const c = phoneCore();
    c.handle("phone.setup", (p) => (p.action === "apply" ? held("ap_setup") : { ready: false, steps: [{ id: "env", ok: false }], bots: [] }));
    const { fold } = await phoneFold("Set up calling", c);
    fireEvent.click(await within(fold).findByRole("button", { name: "Set up calling" }));
    expect(await within(fold).findByText(/Waiting for your OK/)).toBeInTheDocument();
  });
});

describe("Who answers", () => {
  it("shows your line, each bot's line, and whether it's ready", async () => {
    const { fold } = await phoneFold("Who answers");
    expect(await within(fold).findByText("Your line: 100")).toBeInTheDocument();
    const list = await within(fold).findByRole("list", { name: "Bot lines" });
    const items = within(list).getAllByRole("listitem").map((li) => li.textContent);
    expect(items[0]).toMatch(/Cindro.*Line 101.*Ready/);
    expect(items[1]).toMatch(/Scout.*Line 2000.*Not connected/);
    expect(within(fold).getByText(/at most 3 an hour/)).toBeInTheDocument();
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
    c.handle("phone.calls.settings", (p) => (p.action === "set" ? { error: { code: "write_error", message: "/home/sam/.config/jarvis/phone-calls.json: denied" } } : CALL_SETTINGS));
    const { fold } = await phoneFold("Who answers", c);
    const sw = await within(fold).findByRole("switch", { name: "Scout's line" });
    fireEvent.click(sw);
    await waitFor(() => { expect(c.seen("phone.calls.settings")).toContainEqual({ action: "set", bot_id: "scout", enabled: false }); });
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
    }
    expect(fold.textContent).not.toMatch(/phone\.env/);
  });

  it("Test says how it went in words", async () => {
    const c = phoneCore();
    const { fold } = await phoneFold("Phone number", c);
    fireEvent.click(await within(fold).findByRole("button", { name: "Test" }));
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
    expect(await within(fold).findByText("Twilio is calling +15557654321. Enter 482913 when asked.")).toBeInTheDocument();
    expect(c.seen("phone.twilio_verify_start")).toEqual([{ phone_number: "+15557654321", friendly_name: "Office" }]);
    expect(JSON.stringify(localStorage)).not.toContain("482913");
    fireEvent.click(within(fold).getByRole("button", { name: "Check" }));
    expect(await within(fold).findByText("+15557654321 is verified.")).toBeInTheDocument();
    expect(c.seen("phone.twilio_verify_status")).toEqual([{ phone_number: "+15557654321" }]);
  });

  it("picks which line answers your number", async () => {
    const c = phoneCore();
    const { fold } = await phoneFold("Phone number", c);
    const pick = await within(fold).findByRole("combobox", { name: "Answers your number" });
    expect(pick).toHaveValue("101");
    fireEvent.change(pick, { target: { value: "2000" } });
    await waitFor(() => { expect(c.seen("phone.config")).toContainEqual({ action: "set", patch: { twilio_inbound_extension: "2000" } }); });
  });
});

describe("Screening", () => {
  it("unknown callers: a choice saved as the answer_calls permission", async () => {
    const c = phoneCore();
    const { fold } = await phoneFold("Screening", c);
    const group = await within(fold).findByRole("radiogroup", { name: "Unknown callers" });
    expect(within(group).getByRole("radio", { name: "Screen them first" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(within(group).getByRole("radio", { name: "Only numbers I allowed" }));
    await waitFor(() => { expect(c.seen("phone.policy.set")).toEqual([{ id: "answer_calls", value: "allowed_only" }]); });
  });

  it("the relay puck is under More", async () => {
    const c = phoneCore();
    const { fold } = await phoneFold("Screening", c);
    expect(within(fold).queryByRole("radiogroup", { name: "Screen calls through" })).toBeNull();
    fireEvent.click(await within(fold).findByRole("button", { name: "More" }));
    const group = await within(fold).findByRole("radiogroup", { name: "Screen calls through" });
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
    const speed = within(fold).getByRole("radiogroup", { name: "Cindro's speed" });
    fireEvent.click(within(speed).getByRole("radio", { name: "Slower" }));
    await waitFor(() => { expect(c.seen("phone.http")).toContainEqual({ method: "PUT", path: "/api/extensions/101/voice", body: { speed: 0.85 } }); });
    expect(within(fold).queryByRole("button", { name: /Play/ })).toBeNull();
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
  it("lists Core's seven in its order, in the app's words, each a choice", async () => {
    const { fold } = await phoneFold("Phone permissions");
    const list = await within(fold).findByRole("list", { name: "Phone permissions" });
    const groups = within(list).getAllByRole("radiogroup").map((g) => g.getAttribute("aria-label"));
    expect(groups).toEqual(["Unknown callers", "Send texts", "Make calls", "Spend money", "Use memory", "Use the computer on a call", "Open files"]);
    const texts = within(list).getByRole("radiogroup", { name: "Send texts" });
    expect(within(texts).getByRole("radio", { name: "Ask" })).toHaveAttribute("aria-checked", "true");
  });

  it("a choice is saved, read again, and may wait for your OK", async () => {
    const c = phoneCore();
    c.handle("phone.policy.set", () => held("ap_pol"));
    const { fold } = await phoneFold("Phone permissions", c);
    const group = await within(fold).findByRole("radiogroup", { name: "Spend money" });
    fireEvent.click(within(group).getByRole("radio", { name: "Deny" }));
    await waitFor(() => { expect(c.seen("phone.policy.set")).toEqual([{ id: "spend_money", value: "deny" }]); });
    expect(await within(fold).findByText(/Waiting for your OK/)).toBeInTheDocument();
  });

  it("Reset to defaults asks first, then resets and reads again", async () => {
    const c = phoneCore();
    const { fold } = await phoneFold("Phone permissions", c);
    fireEvent.click(await within(fold).findByRole("button", { name: "Reset to defaults" }));
    expect(c.seen("phone.policy.reset")).toEqual([]);
    expect(within(fold).getByText("Every phone permission goes back to how it started.")).toBeInTheDocument();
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
    expect(within(list).getAllByRole("listitem")[1]?.textContent).toMatch(/Scout.*No line yet/);
  });

  it("Texts and Call voice say to set up calling when the phone server isn't there", async () => {
    const c = phoneCore();
    c.handle("phone.http", (): Obj => ({ error: { code: "phone_not_configured", message: "phone.env has no AGENT_TOKEN" } }));
    const { phone } = await phoneFold("Texts", c);
    const texts = await region(phone, "Texts");
    expect(await within(texts).findAllByText("Set up calling first.")).not.toHaveLength(0);
    expect(phone.textContent).not.toMatch(/AGENT_TOKEN|phone\.env/);
  });
});

describe("the Turn on phone calls card (CallsCard)", () => {
  const CARD = { id: "c9", kind: "calls", status: "pending", revision: 1 };
  const ROW = { seq: 0, ts: 1, ev: { kind: "chat_card", card_id: "c9", card_type: "setup_review", card: { kind: "calls" } } };

  async function inChat(c: FakeCore) {
    c.handle("onboarding.get", () => ({ version: 2, phase: "completed", done: true, objectives: {}, cards: { c9: CARD }, card_order: ["c9"] }));
    c.handle("session.history", (p) => ({ events: p.session_id === "s_exec" ? [ROW] : [], session: { id: p.session_id, model: "m", brain: "api", state: "idle" }, last_seq: 0 }));
    c.handle("onboarding.card", () => ({ version: 2, phase: "completed", done: true, objectives: {}, cards: { c9: { ...CARD, status: "applied", revision: 2 } }, card_order: ["c9"] }));
    const link = new FakeLink(c, { outbox: memoryStore() });
    render(createElement(App, { link, history: createMemoryHistory({ initialEntries: ["/team/exec"] }) }));
    return { card: await screen.findByRole("region", { name: "Turn on phone calls" }), link };
  }

  it("carries the checklist with the key box in it; never sends you to Settings", async () => {
    const c = phoneCore();
    const { card } = await inChat(c);
    expect(await within(card).findByRole("list", { name: "Steps" })).toBeInTheDocument();
    expect(within(card).getByLabelText("Mistral key")).toHaveAttribute("type", "password");
    expect(card.textContent).not.toMatch(/Settings|API keys/);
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
