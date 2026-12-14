/**
 * S11 review fixes: signing a brain in on the setup page against Core's real shapes. ChatGPT's
 * device code (Core's provider id `chatgpt`, a shared loginId, the code broadcast, `expiresAt`,
 * StrictMode) and provider keys through the vault card (a key Core holds for an approval, never
 * in the Query cache or the app store, offline, unmount).
 */
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { core, open, state } from "../../../tests/fakes/setupCore";
import type { Services } from "../../services/services";

let captured: Services | undefined;
vi.mock("../../services/services", async (load) => {
  const real = await load<typeof import("../../services/services")>();
  return {
    ...real,
    createServices: (...args: Parameters<typeof real.createServices>) => {
      captured = real.createServices(...args);
      return captured;
    },
  };
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  captured = undefined;
});

const CODE = { type: "chatgptDeviceCode", loginId: "L1", userCode: "ABCD-1234", verificationUrl: "https://auth.openai.com/codex/device" };

describe("ChatGPT on a real Core", () => {
  it("Core's `chatgpt` provider is the ChatGPT tile, and picking it shows the device code", async () => {
    const { c } = core();
    c.handle("auth.chatgpt.login", () => CODE);
    open("/setup", c);
    const brains = await screen.findByRole("radiogroup", { name: "Brain" });
    const tile = within(brains).getByRole("radio", { name: /^ChatGPT/ });
    expect(tile).toHaveAccessibleDescription("Not signed in");
    fireEvent.click(tile);
    const card = await screen.findByRole("region", { name: "Sign in with ChatGPT" });
    await within(card).findByText("ABCD-1234");
  });

  it("Codex not installed: no code, Core's words in plain terms and one way on", async () => {
    const { c } = core(state({ providers: [{ id: "chatgpt", label: "Codex", status: "Codex is not installed on cindro-core.", available: false, models: [] }, { id: "api:anthropic", label: "anthropic", status: "", available: true, models: [{ id: "m", label: "m", efforts: [] }] }] }));
    c.handle("auth.chatgpt.login", () => CODE);
    open("/setup", c);
    fireEvent.click(await screen.findByRole("radio", { name: /^ChatGPT/ }));
    expect(await screen.findByText("Codex isn't installed on the computer that runs Cindro.")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Sign in with ChatGPT" })).toBeNull();
    expect(c.seen("auth.chatgpt.login")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Pick another brain" }));
    expect(screen.getByRole("radio", { name: /^ChatGPT/ })).toHaveFocus();
  });

  it("under StrictMode a shared loginId is never cancelled and the code stays", async () => {
    const { c } = core();
    c.handle("auth.chatgpt.login", () => c.defer());
    open("/setup", c, { strict: true });
    fireEvent.click(await screen.findByRole("radio", { name: /^ChatGPT/ }));
    await waitFor(() => { expect(c.seen("auth.chatgpt.login").length).toBeGreaterThan(0); });
    await act(async () => {
      for (let i = 0; i < c.seen("auth.chatgpt.login").length; i++) c.settle("auth.chatgpt.login", CODE);
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(await screen.findByText("ABCD-1234")).toBeInTheDocument();
    expect(c.seen("auth.chatgpt.cancel")).toHaveLength(0);
    act(() => { c.emit("auth.chatgpt.login", { success: true, loginId: "L1" }); });
    expect(await screen.findByRole("status", { name: "Signed in · ChatGPT" })).toBeInTheDocument();
  });

  it("Core's code broadcast before the reply is not an error", async () => {
    const { c } = core();
    c.handle("auth.chatgpt.login", () => c.defer());
    open("/setup", c);
    fireEvent.click(await screen.findByRole("radio", { name: /^ChatGPT/ }));
    const card = await screen.findByRole("region", { name: "Sign in with ChatGPT" });
    await waitFor(() => { expect(c.seen("auth.chatgpt.login")).toHaveLength(1); });
    act(() => { c.emit("auth.chatgpt.login", { ...CODE, expiresAt: Date.now() + 900_000 }); });
    expect(within(card).queryByRole("alert")).toBeNull();
    act(() => { c.emit("auth.chatgpt.login", {}); });
    expect(within(card).queryByRole("alert")).toBeNull();
    act(() => { c.settle("auth.chatgpt.login", CODE); });
    await within(card).findByText("ABCD-1234");
    act(() => { c.emit("auth.chatgpt.login", { success: false, loginId: "OTHER", error: "Sign-in stopped." }); });
    expect(within(card).queryByRole("alert")).toBeNull();
  });

  it("the timer follows Core's expiresAt for a code it hands out again", async () => {
    const { c } = core();
    c.handle("auth.chatgpt.login", () => ({ ...CODE, expiresAt: Date.now() + 4 * 60 * 1000 }));
    open("/setup", c);
    fireEvent.click(await screen.findByRole("radio", { name: /^ChatGPT/ }));
    const timer = await screen.findByRole("timer");
    expect(timer.textContent).toMatch(/^(4:00|3:59)$/);
  });

  it("a failed code offers Get a new code, which asks Core for a fresh one", async () => {
    const { c } = core();
    c.handle("auth.chatgpt.login", () => CODE);
    open("/setup", c);
    fireEvent.click(await screen.findByRole("radio", { name: /^ChatGPT/ }));
    const card = await screen.findByRole("region", { name: "Sign in with ChatGPT" });
    await within(card).findByText("ABCD-1234");
    act(() => { c.emit("auth.chatgpt.login", { success: false, loginId: "L1", error: "Sign-in stopped. Press Get a new code." }); });
    expect(await within(card).findByRole("alert")).toHaveTextContent("Sign-in stopped. Press Get a new code.");
    expect(within(card).queryByRole("button", { name: "Try again" })).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "Get a new code" }));
    await waitFor(() => { expect(c.seen("auth.chatgpt.login")[1]).toEqual({ device: true, fresh: true }); });
  });

  it("a code that ran out says so, and Get a new code cancels the old sign-in first", async () => {
    const { c } = core();
    // A fresh code is a new sign-in: Core answers it with a new loginId.
    c.handle("auth.chatgpt.login", (p) => (p.fresh === true ? { ...CODE, loginId: "L2", userCode: "WXYZ-9876" } : { ...CODE, expiresAt: Date.now() - 1000 }));
    open("/setup", c);
    fireEvent.click(await screen.findByRole("radio", { name: /^ChatGPT/ }));
    const card = await screen.findByRole("region", { name: "Sign in with ChatGPT" });
    expect(await within(card).findByRole("alert")).toHaveTextContent("That code ran out. Get a new one.");
    expect(within(card).getByRole("timer")).toHaveTextContent("0:00");
    expect(within(card).queryByRole("button", { name: "Copy and open" })).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "Get a new code" }));
    await waitFor(() => { expect(c.seen("auth.chatgpt.cancel")).toEqual([{ login_id: "L1" }]); });
    await waitFor(() => { expect(c.seen("auth.chatgpt.login")[1]).toEqual({ device: true, fresh: true }); });
    await within(card).findByText("WXYZ-9876");
  });

  it("a brain picked last time that still needs signing in shows its fix after a reload", async () => {
    const { c } = core(state({ selection: { provider: "chatgpt", model: "", effort: "" } }));
    c.handle("auth.chatgpt.login", () => CODE);
    open("/setup", c);
    const card = await screen.findByRole("region", { name: "Sign in with ChatGPT" });
    await within(card).findByText("ABCD-1234");
  });

  it("Copy and open says it copied and that it waits for you on ChatGPT", async () => {
    const { c } = core();
    c.handle("auth.chatgpt.login", () => CODE);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: vi.fn(() => Promise.resolve()) } });
    vi.spyOn(window, "open").mockReturnValue(null);
    open("/setup", c);
    fireEvent.click(await screen.findByRole("radio", { name: /^ChatGPT/ }));
    const card = await screen.findByRole("region", { name: "Sign in with ChatGPT" });
    fireEvent.click(await within(card).findByRole("button", { name: "Copy and open" }));
    expect(await within(card).findByRole("status", { name: "Copied · opened ChatGPT" })).toBeInTheDocument();
    expect(within(card).getByText("Waiting for you on ChatGPT…")).toBeInTheDocument();
  });

  it("the code card wears the face being picked above it", async () => {
    const { c } = core();
    c.handle("auth.chatgpt.login", () => CODE);
    open("/setup", c);
    fireEvent.click(await screen.findByRole("radio", { name: "Drop" }));
    fireEvent.click(await screen.findByRole("radio", { name: /^ChatGPT/ }));
    const card = await screen.findByRole("region", { name: "Sign in with ChatGPT" });
    const face = within(card).getByRole("img");
    expect(face.getAttribute("aria-label")).toMatch(/^Cindro/);
    expect(face).toHaveAttribute("data-body", "drop");
  });
});

describe("the vault card on a real Core", () => {
  const SECRET = "sk-proj-SECRET-value-123";

  async function typeKey() {
    fireEvent.click(await screen.findByRole("radio", { name: /^API key/ }));
    fireEvent.click(await screen.findByRole("radio", { name: "OpenAI" }));
    const card = await screen.findByRole("region", { name: "Add your OpenAI API key" });
    const field = within(card).getByLabelText("OpenAI API key");
    fireEvent.change(field, { target: { value: SECRET } });
    return { card, field: field as HTMLInputElement };
  }

  it("a key Core holds for your OK is not called saved until it is applied", async () => {
    const { c } = core();
    c.handle("settings.set", () => ({ needs_approval: true, pending_approval: true, applied: false, state: "awaiting_authorization", approval_id: "ap_k" }));
    open("/setup", c);
    const { card } = await typeKey();
    fireEvent.click(within(card).getByRole("button", { name: "Save" }));
    expect(await within(card).findByText("Waiting for your OK on your phone")).toBeInTheDocument();
    expect(within(card).queryByRole("status", { name: /Saved to the vault/ })).toBeNull();
    act(() => { c.emit("security.configuration_applied", { approval_id: "ap_k", method: "settings.set", ok: true, error: "" }); });
    expect(await within(card).findByRole("status", { name: "Saved to the vault · OpenAI API" })).toBeInTheDocument();
  });

  it("a key whose OK is refused says so and can be typed again", async () => {
    const { c } = core();
    c.handle("settings.set", () => ({ needs_approval: true, applied: false, state: "awaiting_authorization", approval_id: "ap_k" }));
    open("/setup", c);
    const { card } = await typeKey();
    fireEvent.click(within(card).getByRole("button", { name: "Save" }));
    await within(card).findByText("Waiting for your OK on your phone");
    act(() => { c.emit("security.configuration_applied", { approval_id: "ap_k", method: "settings.set", ok: false, error: "denied" }); });
    expect(await within(card).findByRole("alert")).toHaveTextContent("The key wasn't saved: it wasn't allowed.");
    expect(within(card).getByLabelText("OpenAI API key")).toBeEnabled();
  });

  it("after Save the key is in no cache, store, storage, log or DOM", async () => {
    const { c } = core();
    c.handle("settings.set", () => ({ ok: true }));
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((k) => vi.spyOn(console, k));
    open("/setup", c);
    const { card } = await typeKey();
    fireEvent.click(within(card).getByRole("button", { name: "Save" }));
    await within(card).findByRole("status", { name: "Saved to the vault · OpenAI API" });
    const s = captured;
    expect(s).toBeDefined();
    if (!s) return;
    expect(JSON.stringify(s.query.getQueryCache().getAll().map((q) => [q.queryKey, q.state.data]))).not.toContain(SECRET);
    expect(JSON.stringify(s.app.getState().data)).not.toContain(SECRET);
    expect(document.body.innerHTML).not.toContain(SECRET);
    expect(JSON.stringify(Object.entries(localStorage))).not.toContain(SECRET);
    for (const spy of logs) expect(JSON.stringify(spy.mock.calls)).not.toContain(SECRET);
  });

  it("after Save the card collapses to say the key is saved", async () => {
    const { c } = core();
    c.handle("settings.set", () => ({ ok: true }));
    open("/setup", c);
    const { card } = await typeKey();
    fireEvent.click(within(card).getByRole("button", { name: "Save" }));
    await within(card).findByRole("status", { name: "Saved to the vault · OpenAI API" });
    expect(within(card).queryByLabelText("OpenAI API key")).toBeNull();
    expect(within(card).getByRole("heading", { name: "OpenAI API key saved" })).toBeInTheDocument();
  });

  it("saved, but the brain still isn't ready: the card says what comes next", async () => {
    const t = core();
    t.c.handle("settings.set", () => {
      t.set(state({ providers: [{ id: "api:openai", label: "openai", status: "Configure or verify a model in Models settings.", available: false, models: [] }] }));
      return { ok: true };
    });
    open("/setup", t.c);
    const { card } = await typeKey();
    fireEvent.click(within(card).getByRole("button", { name: "Save" }));
    await within(card).findByRole("status", { name: "Saved to the vault · OpenAI API" });
    expect(await screen.findByText("Key saved. Cindro still has to check a model for it.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check again" })).toBeInTheDocument();
  });

  it("offline, Save keeps nothing: no call, nothing queued, the field cleared", async () => {
    const { c } = core();
    c.handle("settings.set", () => ({ ok: true }));
    const { link, outbox } = open("/setup", c);
    const { card, field } = await typeKey();
    act(() => { link.close(); });
    fireEvent.click(within(card).getByRole("button", { name: "Save" }));
    expect(await within(card).findByRole("alert")).toBeInTheDocument();
    expect(c.seen("settings.set")).toHaveLength(0);
    expect(JSON.stringify(outbox.load() ?? null)).not.toContain(SECRET);
    expect(field.value).toBe("");
  });

  it("leaving with a typed key zeroes the field", async () => {
    const { c } = core();
    open("/setup", c);
    const { field } = await typeKey();
    fireEvent.click(screen.getByRole("radio", { name: /Anthropic/ }));
    await waitFor(() => { expect(field.isConnected).toBe(false); });
    expect(field.value).toBe("");
  });

  it("the key field is not offered to the password manager", async () => {
    const { c } = core();
    open("/setup", c);
    const { field } = await typeKey();
    expect(field).toHaveAttribute("autocomplete", "new-password");
    expect(field).toHaveAttribute("data-1p-ignore");
    expect(field).toHaveAttribute("data-lpignore", "true");
    expect(field).toHaveAttribute("placeholder", "Paste your key");
  });
});
