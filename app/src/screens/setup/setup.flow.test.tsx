/**
 * S11 the setup page through the real app and a FakeCore shaped like a live jarvisd's v2
 * onboarding (PLAN S11 build notes): Stage mode, the look and the brain, ChatGPT's device code,
 * the vault card, the setup chat with its cards, Later, I'm done, You're set, and the same cards
 * in any chat.
 */
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { active, CHAT, core, IDENTITY, open, state } from "../../../tests/fakes/setupCore";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("Stage mode", () => {
  it("a first run sends every page to /setup with no navigation", async () => {
    const { c } = core();
    const { history } = open("/home", c);
    await screen.findByRole("heading", { name: "Wake your Cindro" });
    expect(history.location.pathname).toBe("/setup");
    expect(screen.queryByRole("navigation")).toBeNull();
  });

  it("a setup in progress keeps you on /setup too", async () => {
    const { c } = core(state({ phase: "active", session_id: "s_setup" }), CHAT);
    const { history } = open("/team", c);
    await waitFor(() => { expect(history.location.pathname).toBe("/setup"); });
  });

  it("finished, paused or an older Core (no phase) never redirects", async () => {
    for (const st of [state({ phase: "completed", done: true }), state({ phase: "suspended", session_id: "s_setup" }), { done: false, objectives: { identity: "open" } }]) {
      const { c } = core(st);
      const { history } = open("/home", c);
      await screen.findByRole("main");
      await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
      expect(history.location.pathname).toBe("/home");
      document.body.innerHTML = "";
    }
  });
});

describe("the look and the brain", () => {
  it("picks a body, a colour, a personality and a ready brain, then wakes Cindro", async () => {
    const { c } = core();
    open("/setup", c);
    await screen.findByRole("heading", { name: "Wake your Cindro" });
    const bodies = screen.getByRole("radiogroup", { name: "Body" });
    expect(within(bodies).getAllByRole("radio")).toHaveLength(7);
    fireEvent.click(within(bodies).getByRole("radio", { name: "Drop" }));
    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Colour" })).getByRole("radio", { name: "Blue" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Personality" }), { target: { value: "Calm and direct" } });
    const wake = screen.getByRole("button", { name: "Wake Cindro" });
    expect(wake).toBeDisabled();
    const brains = screen.getByRole("radiogroup", { name: "Brain" });
    expect(within(brains).getByRole("radio", { name: "ChatGPT" })).toHaveAccessibleDescription("Not signed in");
    fireEvent.click(within(brains).getByRole("radio", { name: "API key" }));
    expect(wake).toBeEnabled();
    fireEvent.click(wake);
    await waitFor(() => {
      expect(c.seen("onboarding.start")[0]).toEqual({ body: "drop", colour: "#5b8def", personality: "Calm and direct", provider: "api:anthropic", model: "model-a" });
    });
  });

  it("Core's refusal is shown in its own words", async () => {
    const { c } = core();
    c.handle("onboarding.start", () => ({ error: { code: "provider_unavailable", message: "Anthropic said the key was revoked." } }));
    open("/setup", c);
    fireEvent.click(await screen.findByRole("radio", { name: "API key" }));
    fireEvent.click(screen.getByRole("button", { name: "Wake Cindro" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Anthropic said the key was revoked.");
  });

  it("ChatGPT: a device code with a 15:00 ring, Copy and open, then a Signed in pill", async () => {
    const { c } = core();
    c.handle("auth.chatgpt.login", () => ({ type: "chatgptDeviceCode", loginId: "L1", userCode: "ABCD-1234", verificationUrl: "https://auth.openai.com/codex/device" }));
    const write = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: write } });
    const popup = vi.spyOn(window, "open").mockReturnValue(null);
    open("/setup", c);
    fireEvent.click(await screen.findByRole("radio", { name: /ChatGPT/ }));
    const card = await screen.findByRole("region", { name: "Sign in with ChatGPT" });
    await within(card).findByText("ABCD-1234");
    expect(c.seen("auth.chatgpt.login")[0]).toEqual({ device: true });
    expect(within(card).getByRole("timer")).toHaveTextContent(/1[45]:[0-5]\d/);
    fireEvent.click(within(card).getByRole("button", { name: "Copy and open" }));
    expect(write).toHaveBeenCalledWith("ABCD-1234");
    expect(popup).toHaveBeenCalledWith("https://auth.openai.com/codex/device", "_blank", "noopener");
    act(() => { c.emit("auth.chatgpt.login", { success: true, loginId: "L1", error: null }); });
    expect(await screen.findByRole("status", { name: "Signed in · ChatGPT" })).toBeInTheDocument();
  });

  it("ChatGPT: the exact error and one Try again", async () => {
    const { c } = core();
    let n = 0;
    c.handle("auth.chatgpt.login", () => ({ loginId: `L${String(++n)}`, userCode: "WXYZ-0000", verificationUrl: "https://auth.openai.com/codex/device" }));
    open("/setup", c);
    fireEvent.click(await screen.findByRole("radio", { name: /ChatGPT/ }));
    const card = await screen.findByRole("region", { name: "Sign in with ChatGPT" });
    await within(card).findByText("WXYZ-0000");
    act(() => { c.emit("auth.chatgpt.login", { success: false, loginId: "L1", error: "Device code sign-in is turned off for this account." }); });
    expect(await within(card).findByRole("alert")).toHaveTextContent("Device code sign-in is turned off for this account.");
    fireEvent.click(within(card).getByRole("button", { name: "Get a new code" }));
    await waitFor(() => { expect(c.seen("auth.chatgpt.login")).toHaveLength(2); });
  });

  it("leaving the ChatGPT card cancels its sign-in", async () => {
    const { c } = core();
    c.handle("auth.chatgpt.login", () => ({ loginId: "L1", userCode: "ABCD-1234", verificationUrl: "https://auth.openai.com/codex/device" }));
    c.handle("auth.chatgpt.cancel", () => ({}));
    open("/setup", c);
    fireEvent.click(await screen.findByRole("radio", { name: /ChatGPT/ }));
    await screen.findByText("ABCD-1234");
    fireEvent.click(screen.getByRole("radio", { name: "API key" }));
    await waitFor(() => { expect(c.seen("auth.chatgpt.cancel")[0]).toEqual({ login_id: "L1" }); });
  });

  it("an API key goes through the vault card: secure, cleared, never kept anywhere", async () => {
    const { c } = core();
    c.handle("settings.set", () => ({ ok: true }));
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((k) => vi.spyOn(console, k));
    const { link, outbox } = open("/setup", c);
    const call = vi.spyOn(link, "call");
    fireEvent.click(await screen.findByRole("radio", { name: "API key" }));
    fireEvent.click(await screen.findByRole("radio", { name: "OpenAI" }));
    const card = await screen.findByRole("region", { name: "Add your OpenAI API key" });
    expect(card).toHaveTextContent("Goes straight to Cindro's vault. I never see it.");
    const field = within(card).getByLabelText("OpenAI API key");
    const SECRET = "sk-proj-SECRET-value-123";
    fireEvent.change(field, { target: { value: SECRET } });
    fireEvent.click(within(card).getByRole("button", { name: "Save" }));
    await within(card).findByRole("status", { name: "Saved to the vault · OpenAI API" });
    expect(c.seen("settings.set")[0]).toEqual({ patch: { api_keys: { openai: SECRET } } });
    expect(call).toHaveBeenCalledWith("settings.set", expect.anything(), { secure: true });
    expect((field as HTMLInputElement).value).toBe("");
    expect(document.body.innerHTML).not.toContain(SECRET);
    expect(JSON.stringify(Object.entries(localStorage))).not.toContain(SECRET);
    expect(JSON.stringify(outbox.load() ?? null)).not.toContain(SECRET);
    for (const spy of logs) expect(JSON.stringify(spy.mock.calls)).not.toContain(SECRET);
    await waitFor(() => { expect(c.seen("onboarding.get").length).toBeGreaterThan(1); });
  });
});

describe("the setup chat", () => {
  it("shows Cindro, what's set up so far, and each setup card in the chat", async () => {
    const { c } = core(active(), CHAT);
    open("/setup", c);
    await screen.findByRole("heading", { name: "Setting up Cindro" });
    const glance = screen.getByRole("navigation", { name: "Set up so far" });
    fireEvent.click(within(glance).getByRole("button", { name: "8 to go" }));
    const all = within(glance).getByRole("list", { name: "Everything to set up" });
    expect(within(all).getByText("About you")).toBeInTheDocument();
    expect(within(all).getAllByRole("listitem")).toHaveLength(9);
    const card = await screen.findByRole("region", { name: "Who we are" });
    expect(within(card).getByRole("textbox", { name: "My name" })).toHaveValue("Nova");
    expect(within(card).getByRole("textbox", { name: "Your name" })).toHaveValue("Sam");
  });

  it("a raw CINDRO_CARD line is never shown", async () => {
    const { c } = core(active(), CHAT);
    open("/setup", c);
    await screen.findByText("Hi! I'm here.");
    expect(document.body.textContent).not.toContain("CINDRO_CARD");
  });

  it("Use this sends only what changed at the card's revision, then the card becomes a Done pill", async () => {
    const t = core(active(), CHAT);
    t.c.handle("onboarding.card", () => t.set(active({ cards: { c1: { ...IDENTITY, user_name: "Samuel", status: "applied", revision: 2 } } })));
    open("/setup", t.c);
    const card = await screen.findByRole("region", { name: "Who we are" });
    fireEvent.change(within(card).getByRole("textbox", { name: "Your name" }), { target: { value: "Samuel" } });
    fireEvent.click(within(card).getByRole("button", { name: "Use this" }));
    await waitFor(() => {
      expect(t.c.seen("onboarding.card")[0]).toEqual({ card_id: "c1", action: "apply", changes: { user_name: "Samuel" }, card_revision: 1 });
    });
    expect(await screen.findByRole("status", { name: "Done · Who we are · Nova · Samuel" })).toBeInTheDocument();
  });

  it("a card that needs your OK says it is waiting", async () => {
    const t = core(active(), CHAT);
    t.c.handle("onboarding.card", () => ({ ...t.get(), approval_id: "ap_7" }));
    open("/setup", t.c);
    const card = await screen.findByRole("region", { name: "Who we are" });
    fireEvent.click(within(card).getByRole("button", { name: "Use this" }));
    expect(await within(card).findByText("Waiting for your OK")).toBeInTheDocument();
  });

  it("Skip on a card skips it and grants nothing", async () => {
    const t = core(active(), CHAT);
    t.c.handle("onboarding.card", () => t.set(active({ cards: { c1: { ...IDENTITY, status: "dismissed", revision: 2 } } })));
    open("/setup", t.c);
    const card = await screen.findByRole("region", { name: "Who we are" });
    fireEvent.click(within(card).getByRole("button", { name: "Skip" }));
    await waitFor(() => {
      expect(t.c.seen("onboarding.card")[0]).toEqual({ card_id: "c1", action: "dismiss", changes: {}, card_revision: 1 });
    });
    expect(await screen.findByRole("status", { name: "Skipped · Who we are" })).toBeInTheDocument();
    for (const m of ["settings.set", "approval.respond", "connector.grant", "connector.google.oauth.begin", "onboarding.objective", "profile.set", "vault.add"]) {
      expect(t.c.seen(m)).toHaveLength(0);
    }
  });

  it("Later on the page pauses setup and frees the app", async () => {
    const t = core(active(), CHAT);
    const { history } = open("/setup", t.c);
    await screen.findByRole("heading", { name: "Setting up Cindro" });
    fireEvent.click(screen.getByRole("button", { name: "Finish later" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/home"); });
    expect(t.c.seen("onboarding.suspend")).toHaveLength(1);
  });

  it("I'm done finishes and shows You're set: skipped items offer Do it now", async () => {
    const t = core(active(), CHAT);
    const { history } = open("/setup", t.c);
    await screen.findByRole("heading", { name: "Setting up Cindro" });
    fireEvent.click(screen.getByRole("button", { name: "I'm done" }));
    await screen.findByRole("heading", { name: "You're set" });
    expect(t.c.seen("onboarding.finish")).toHaveLength(1);
    const list = screen.getByRole("list", { name: "What's set up" });
    const team = within(list).getByText("Your team").closest("li");
    expect(team).not.toBeNull();
    fireEvent.click(within(team as HTMLElement).getByRole("button", { name: "Do it now: Your team" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
    await waitFor(() => { expect(screen.getByRole("combobox", { name: /Message/ })).toHaveValue("Help me set up my team"); });
  });

  it("You're set offers Show me around and Start a task", async () => {
    const t = core(state({ phase: "completed", done: true, session_id: "s_setup" }));
    const { history } = open("/setup", t.c);
    await screen.findByRole("heading", { name: "You're set" });
    fireEvent.click(screen.getByRole("button", { name: "Show me around" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/home"); });
  });

  it("a paused setup offers Resume", async () => {
    const t = core(state({ phase: "suspended", session_id: "s_setup" }), CHAT);
    open("/setup", t.c);
    fireEvent.click(await screen.findByRole("button", { name: "Resume setup" }));
    await waitFor(() => { expect(t.c.seen("onboarding.reset")).toHaveLength(1); });
    await screen.findByRole("heading", { name: "Setting up Cindro" });
  });
});

describe("setup cards in any chat", () => {
  it("a setup card row in Cindro's chat after setup is a read-only line (Core refuses its buttons)", async () => {
    const t = core(state({ phase: "completed", done: true, session_id: "s_setup", cards: { c1: IDENTITY }, card_order: ["c1"] }), CHAT);
    open("/team/exec", t.c);
    expect(await screen.findByText(/Who we are · left from setup/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Use this" })).toBeNull();
  });

  it("\"set up my phone\" in a chat brings the pair card into that chat", async () => {
    const t = core(state({ phase: "completed", done: true }));
    const { history } = open("/team/exec", t.c);
    const box = await screen.findByRole("combobox", { name: /Message/ });
    fireEvent.change(box, { target: { value: "set up my phone" } });
    fireEvent.click(await screen.findByRole("button", { name: /Show the pair card/ }));
    const card = await screen.findByRole("region", { name: "Pair your phone" });
    expect(history.location.pathname).toBe("/team/exec");
    expect(box).toHaveValue("");
    expect(screen.queryByRole("button", { name: /Show the pair card/ })).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "Open phone setup" }));
    await waitFor(() => { expect(history.location.search).toMatch(/sheet=connected/); });
  });
});
