/**
 * P07: Settings › Safety › Vault. One section with folds: Keys, Sign-ins, Passwords, Recovery PIN
 * and More (browser profiles, key backup). Secrets go from a SecureField to Core once, in a secure
 * call, and are never on the page, in a store, in the query cache or in a log.
 */
import { act, fireEvent, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { roleLink, sent } from "../../../../tests/unit/harness/connectedCore";
import { held } from "../../../../tests/unit/harness/safetyCore";
import { LOCAL, openTile, PROFILE, vaultCore } from "../../../../tests/unit/harness/vaultCore";
import type { FakeLink } from "../../../protocol/link/FakeLink";

const region = (root: HTMLElement, name: string) => within(root).findByRole("region", { name });

async function open(root: HTMLElement, name: string) {
  const r = await region(root, name);
  fireEvent.click(await within(r).findByRole("button", { name: `Open ${name}` }));
  return r;
}

/** Opens Safety, then the Vault, then one of its folds. */
async function vaultFold(name: string, c = vaultCore(), link?: FakeLink) {
  const t = await openTile("safety", c, link);
  const vault = await open(t.panel, "Vault");
  const fold = await open(vault, name);
  return { ...t, vault, fold };
}

const spyCall = (link: FakeLink) => vi.spyOn(link, "call");

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("Vault (P07) opens short", () => {
  it("is one line in Safety; open, it shows its folds, each one line, nothing unfolded", async () => {
    const { panel } = await openTile("safety", vaultCore());
    const vault = await region(panel, "Vault");
    expect(await within(vault).findByText("2 keys · ChatGPT signed in")).toBeInTheDocument();
    fireEvent.click(within(vault).getByRole("button", { name: "Open Vault" }));
    for (const [name, line] of [
      ["Keys", "2 saved"],
      ["Sign-ins", "ChatGPT signed in"],
      ["Passwords", "2 passwords"],
      ["Recovery PIN", "Not set yet"],
      ["More", "Browser profiles and key backup"],
    ] as const) {
      const r = await region(vault, name);
      expect(await within(r).findByText(line)).toBeInTheDocument();
      expect(within(r).getByRole("button", { name: `Open ${name}` })).toHaveAttribute("aria-expanded", "false");
    }
    expect(vault.textContent).not.toMatch(/api_keys|vaultwarden_|provider|profile_id|session/i);
  });

  it("the phone has no Passwords or More (Core keeps them on computers)", async () => {
    const c = vaultCore();
    const { panel } = await openTile("safety", c, roleLink(c, "phone"));
    const vault = await open(panel, "Vault");
    for (const name of ["Keys", "Sign-ins", "Recovery PIN"]) expect(await region(vault, name)).toBeInTheDocument();
    expect(within(vault).queryByRole("region", { name: "Passwords" })).toBeNull();
    expect(within(vault).queryByRole("region", { name: "More" })).toBeNull();
    expect(c.seen("vault.list")).toEqual([]);
  });
});

describe("Keys", () => {
  it("lists each service's key as saved or not, by name", async () => {
    const { fold } = await vaultFold("Keys");
    const list = await within(fold).findByRole("list", { name: "Keys" });
    const items = within(list).getAllByRole("listitem").map((li) => li.textContent);
    expect(items[0]).toMatch(/OpenAI.*Saved/);
    expect(items[1]).toMatch(/Anthropic.*Saved/);
    expect(items.some((t) => /Gemini.*Not saved/.test(t))).toBe(true);
    expect(within(list).getByRole("button", { name: "Replace OpenAI key" })).toBeInTheDocument();
    expect(within(list).getByRole("button", { name: "Add Gemini key" })).toBeInTheDocument();
  });

  it("Add sends the key once, in a secure call, and clears the field", async () => {
    const c = vaultCore();
    const t = await openTile("safety", c);
    const call = spyCall(t.link);
    const vault = await open(t.panel, "Vault");
    const fold = await open(vault, "Keys");
    fireEvent.click(await within(fold).findByRole("button", { name: "Add Gemini key" }));
    const form = within(fold).getByRole("group", { name: "Add Gemini key" });
    const field = within(form).getByLabelText("Gemini key");
    fireEvent.change(field, { target: { value: "AIza-SECRET-1" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(sent(c, "settings.set")).toEqual([{ patch: { api_keys: { gemini: "AIza-SECRET-1" } } }]); });
    expect(call).toHaveBeenCalledWith("settings.set", expect.anything(), expect.objectContaining({ secure: true }));
    expect(await within(fold).findByRole("status")).toHaveTextContent("Saved");
    expect(document.body.innerHTML).not.toContain("AIza-SECRET-1");
    await waitFor(() => { expect(c.seen("settings.get").length).toBeGreaterThan(1); });
  });

  it("a held key change waits for your OK, then says Saved", async () => {
    const c = vaultCore();
    c.handle("settings.set", () => held("a-key"));
    const { fold } = await vaultFold("Keys", c);
    fireEvent.click(await within(fold).findByRole("button", { name: "Replace OpenAI key" }));
    const form = within(fold).getByRole("group", { name: "Replace OpenAI key" });
    fireEvent.change(within(form).getByLabelText("OpenAI key"), { target: { value: "sk-NEW" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(within(fold).getByRole("status")).toHaveTextContent("Waiting for your OK"); });
    act(() => { c.emit("security.configuration_applied", { approval_id: "a-key", method: "settings.set", ok: true, error: "" }); });
    await waitFor(() => { expect(within(fold).getByRole("status")).toHaveTextContent("Saved"); });
  });

  it("Remove says what it will do, then clears the key", async () => {
    const c = vaultCore();
    const { fold } = await vaultFold("Keys", c);
    fireEvent.click(await within(fold).findByRole("button", { name: "Remove OpenAI key" }));
    expect(within(fold).getByText("This will: remove the OpenAI key. Bots using it stop until you add one.")).toBeInTheDocument();
    expect(c.seen("settings.set")).toEqual([]);
    fireEvent.click(within(fold).getByRole("button", { name: "Remove" }));
    await waitFor(() => { expect(sent(c, "settings.set")).toEqual([{ patch: { api_keys: { openai: "" } } }]); });
  });
});

describe("Sign-ins", () => {
  it("ChatGPT: who is signed in, its limits, and Sign out", async () => {
    const c = vaultCore();
    const { fold } = await vaultFold("Sign-ins", c);
    expect(await within(fold).findByText("Signed in as sam@x.com · plus")).toBeInTheDocument();
    expect(await within(fold).findByText(/42% of 5 hours used/)).toBeInTheDocument();
    expect(within(fold).getByText(/10% of the week used/)).toBeInTheDocument();
    fireEvent.click(within(fold).getByRole("button", { name: "Sign out of ChatGPT" }));
    await waitFor(() => { expect(c.seen("auth.chatgpt.logout")).toHaveLength(1); });
  });

  it("ChatGPT not signed in: Sign in shows the device code", async () => {
    const c = vaultCore();
    c.handle("auth.chatgpt.status", () => ({ signed_in: false }));
    const { fold } = await vaultFold("Sign-ins", c);
    fireEvent.click(await within(fold).findByRole("button", { name: "Sign in to ChatGPT" }));
    expect(await within(fold).findByText("ABCD-1234")).toBeInTheDocument();
    expect(c.seen("auth.chatgpt.login")[0]).toEqual({ device: true });
  });

  it("Claude: signed in from Core's health; signing in off a Core server says where to do it", async () => {
    const c = vaultCore();
    c.handle("auth.health", () => ({ claude: { ok: false, detail: "expired" }, _checked_at: 1 }));
    const { fold } = await vaultFold("Sign-ins", c);
    expect(await within(fold).findByText("Claude needs signing in again.")).toBeInTheDocument();
    fireEvent.click(within(fold).getByRole("button", { name: "Sign in to Claude" }));
    expect(await within(fold).findByText("Claude signs in on Cindro Core's own computer, not from here.")).toBeInTheDocument();
    expect(within(fold).getByRole("button", { name: "Ask Cindro to help" })).toBeInTheDocument();
  });

  it("Claude on a Core server: the link, then the code from a secret field", async () => {
    const c = vaultCore();
    c.handle("auth.claude.login", () => ({ login_id: "CL1", running: true, url: "https://claude.ai/oauth/authorize?x=1", awaiting_code: true }));
    c.handle("auth.claude.code", () => ({ ok: true }));
    const t = await openTile("safety", c);
    const call = spyCall(t.link);
    const fold = await open(await open(t.panel, "Vault"), "Sign-ins");
    fireEvent.click(await within(fold).findByRole("button", { name: "Sign in to Claude" }));
    expect(await within(fold).findByRole("link", { name: "Open Claude's sign-in page" })).toHaveAttribute("href", "https://claude.ai/oauth/authorize?x=1");
    fireEvent.change(within(fold).getByLabelText("Code from Claude"), { target: { value: "code_ABCDEFGH" } });
    fireEvent.click(within(fold).getByRole("button", { name: "Finish signing in" }));
    await waitFor(() => { expect(c.seen("auth.claude.code")).toEqual([{ login_id: "CL1", code: "code_ABCDEFGH" }]); });
    expect(call).toHaveBeenCalledWith("auth.claude.code", expect.anything(), expect.objectContaining({ secure: true }));
    expect(document.body.innerHTML).not.toContain("code_ABCDEFGH");
  });
});

describe("Passwords", () => {
  it("lists each site with its login style; a Vaultwarden one is set in Vaultwarden", async () => {
    const { fold } = await vaultFold("Passwords");
    const list = await within(fold).findByRole("list", { name: "Passwords" });
    expect(within(list).getByText("shop.example.com")).toBeInTheDocument();
    expect(within(list).getByRole("switch", { name: "Log in by itself on shop.example.com" })).toHaveAttribute("aria-checked", "false");
    expect(within(list).getByText("bank.example.com")).toBeInTheDocument();
    expect(within(list).getByText("Logs in by itself · set in Vaultwarden")).toBeInTheDocument();
    expect(within(list).queryByRole("switch", { name: /bank\.example\.com/ })).toBeNull();
    expect(within(list).queryByRole("button", { name: "Remove bank.example.com" })).toBeNull();
  });

  it("the switch sends the whole entry with the new style", async () => {
    const c = vaultCore();
    const { fold } = await vaultFold("Passwords", c);
    fireEvent.click(await within(fold).findByRole("switch", { name: "Log in by itself on shop.example.com" }));
    await waitFor(() => {
      expect(sent(c, "vault.update")).toEqual([{ id: LOCAL.id, origin: LOCAL.origin, username: LOCAL.username, profile_id: "", domain: "personal", mode: "auto" }]);
    });
    await waitFor(() => { expect(c.seen("vault.list").length).toBeGreaterThan(1); });
  });

  it("Remove confirms, then removes", async () => {
    const c = vaultCore();
    const { fold } = await vaultFold("Passwords", c);
    fireEvent.click(await within(fold).findByRole("button", { name: "Remove shop.example.com" }));
    expect(within(fold).getByText("This will: remove the password for shop.example.com from the vault.")).toBeInTheDocument();
    fireEvent.click(within(fold).getByRole("button", { name: "Remove" }));
    await waitFor(() => { expect(sent(c, "vault.remove")).toEqual([{ id: LOCAL.id }]); });
  });

  it("Add a password sends it once, securely, and it never stays on the page", async () => {
    const c = vaultCore();
    const t = await openTile("safety", c);
    const call = spyCall(t.link);
    const fold = await open(await open(t.panel, "Vault"), "Passwords");
    fireEvent.click(await within(fold).findByRole("button", { name: "Add a password" }));
    const form = within(fold).getByRole("group", { name: "Add a password" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Site address" }), { target: { value: "https://mail.example.com" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "Username" }), { target: { value: "sam" } });
    fireEvent.change(within(form).getByLabelText("Password"), { target: { value: "hunter2-SECRET" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(sent(c, "vault.add")).toEqual([{ origin: "https://mail.example.com", username: "sam", password: "hunter2-SECRET", mode: "ask" }]);
    });
    expect(call).toHaveBeenCalledWith("vault.add", expect.anything(), expect.objectContaining({ secure: true }));
    expect(document.body.innerHTML).not.toContain("hunter2-SECRET");
  });

  it("a locked vault says so", async () => {
    const c = vaultCore();
    c.handle("vault.list", () => ({ entries: [], open: false }));
    const { fold } = await vaultFold("Passwords", c);
    expect(await within(fold).findByText("The vault is locked.")).toBeInTheDocument();
  });

  it("Vaultwarden: connected shows Sync now and what it changed", async () => {
    const c = vaultCore();
    const { fold } = await vaultFold("Passwords", c);
    const vw = await region(fold, "Vaultwarden");
    expect(within(vw).getByText("Connected · 1 password")).toBeInTheDocument();
    fireEvent.click(within(vw).getByRole("button", { name: "Sync now" }));
    expect(await within(vw).findByText("Added 2, updated 1, removed 0.")).toBeInTheDocument();
  });

  it("Vaultwarden: Connect sends its three secrets in a secure call", async () => {
    const c = vaultCore();
    c.handle("vault.list", () => ({ entries: [LOCAL], open: true }));
    const t = await openTile("safety", c);
    const call = spyCall(t.link);
    const fold = await open(await open(t.panel, "Vault"), "Passwords");
    const vw = await region(fold, "Vaultwarden");
    fireEvent.click(within(vw).getByRole("button", { name: "Connect Vaultwarden" }));
    const form = within(vw).getByRole("group", { name: "Connect Vaultwarden" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Server address" }), { target: { value: "https://vw.example.com" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "Collection" }), { target: { value: "col-1" } });
    fireEvent.change(within(form).getByLabelText("Client ID"), { target: { value: "user.ID-SECRET" } });
    fireEvent.change(within(form).getByLabelText("Client secret"), { target: { value: "CS-SECRET" } });
    fireEvent.change(within(form).getByLabelText("Master password"), { target: { value: "MP-SECRET" } });
    fireEvent.click(within(form).getByRole("button", { name: "Connect" }));
    await waitFor(() => {
      expect(sent(c, "vault.vaultwarden.configure")).toEqual([{ server: "https://vw.example.com", collection_id: "col-1", client_id: "user.ID-SECRET", client_secret: "CS-SECRET", master_password: "MP-SECRET" }]);
    });
    expect(call).toHaveBeenCalledWith("vault.vaultwarden.configure", expect.anything(), expect.objectContaining({ secure: true }));
    for (const s of ["user.ID-SECRET", "CS-SECRET", "MP-SECRET"]) expect(document.body.innerHTML).not.toContain(s);
  });
});

describe("Recovery PIN", () => {
  it("Set: two matching fields of 6–12 digits, sent once in a secure call", async () => {
    const c = vaultCore();
    const t = await openTile("safety", c);
    const call = spyCall(t.link);
    const fold = await open(await open(t.panel, "Vault"), "Recovery PIN");
    const form = await within(fold).findByRole("group", { name: "Set a recovery PIN" });
    const save = within(form).getByRole("button", { name: "Save PIN" });
    fireEvent.change(within(form).getByLabelText("New PIN"), { target: { value: "482916" } });
    fireEvent.change(within(form).getByLabelText("New PIN again"), { target: { value: "482917" } });
    expect(save).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(save);
    expect(c.seen("recovery_pin.set")).toEqual([]);
    fireEvent.change(within(form).getByLabelText("New PIN again"), { target: { value: "482916" } });
    expect(save).toHaveAttribute("aria-disabled", "false");
    fireEvent.click(save);
    await waitFor(() => { expect(sent(c, "recovery_pin.set")).toEqual([{ pin: "482916" }]); });
    expect(call).toHaveBeenCalledWith("recovery_pin.set", expect.anything(), expect.objectContaining({ secure: true }));
    expect(document.body.innerHTML).not.toContain("482916");
    await waitFor(() => { expect(c.seen("recovery_pin.status").length).toBeGreaterThan(1); });
  });

  it("Change sends the current PIN too", async () => {
    const c = vaultCore();
    c.handle("recovery_pin.status", () => ({ set: true, locked_until: 0, usable: true, approval_phones: [] }));
    const { vault } = await vaultFold("Keys", c);
    const pin = await region(vault, "Recovery PIN");
    expect(within(pin).getByText("Set")).toBeInTheDocument();
    fireEvent.click(within(pin).getByRole("button", { name: "Open Recovery PIN" }));
    const form = within(pin).getByRole("group", { name: "Change the recovery PIN" });
    fireEvent.change(within(form).getByLabelText("Current PIN"), { target: { value: "111111" } });
    fireEvent.change(within(form).getByLabelText("New PIN"), { target: { value: "222222" } });
    fireEvent.change(within(form).getByLabelText("New PIN again"), { target: { value: "222222" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save PIN" }));
    await waitFor(() => { expect(sent(c, "recovery_pin.set")).toEqual([{ pin: "222222", current_pin: "111111" }]); });
  });

  it("an exposed computer with no phone and no PIN says to set it from the phone", async () => {
    const c = vaultCore();
    c.handle("recovery_pin.set", () => ({ error: { code: "independent_authorization_required", message: "x" } }));
    const { fold } = await vaultFold("Recovery PIN", c);
    const form = await within(fold).findByRole("group", { name: "Set a recovery PIN" });
    fireEvent.change(within(form).getByLabelText("New PIN"), { target: { value: "482916" } });
    fireEvent.change(within(form).getByLabelText("New PIN again"), { target: { value: "482916" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save PIN" }));
    expect(await within(fold).findByText("Set it from your phone first.")).toBeInTheDocument();
  });

  it("a locked PIN says until when; a phone with fingerprint keys says what the PIN is still for", async () => {
    const c = vaultCore();
    const until = new Date(2026, 11, 14, 15, 30).getTime();
    c.handle("recovery_pin.status", () => ({ set: true, locked_until: until, usable: false, approval_phones: [{ device_id: "d1", biometric: true }] }));
    const { vault } = await vaultFold("Keys", c);
    const pin = await region(vault, "Recovery PIN");
    expect(await within(pin).findByText(/Locked until/)).toBeInTheDocument();
    fireEvent.click(within(pin).getByRole("button", { name: "Open Recovery PIN" }));
    expect(within(pin).getByText("Your phone's fingerprint OKs changes; the PIN still unlocks the key backup.")).toBeInTheDocument();
  });
});

describe("More", () => {
  it("browser profiles: who uses each, share with another bot, remove after confirming", async () => {
    const c = vaultCore();
    const { fold } = await vaultFold("More", c);
    const list = await within(fold).findByRole("list", { name: "Browser profiles" });
    expect(within(list).getByText("Scout's browser · school")).toBeInTheDocument();
    fireEvent.click(within(list).getByRole("switch", { name: "Share Scout's browser with Cindro" }));
    await waitFor(() => { expect(sent(c, "browser.profile.share")).toEqual([{ id: PROFILE.id, bot_id: "exec", on: true }]); });
    fireEvent.click(within(list).getByRole("button", { name: "Remove Scout's browser" }));
    expect(within(fold).getByText("This will: delete Scout's browser and everything it keeps (sign-ins, history).")).toBeInTheDocument();
    fireEvent.click(within(fold).getByRole("button", { name: "Remove" }));
    await waitFor(() => { expect(sent(c, "browser.profile.remove")).toEqual([{ id: PROFILE.id }]); });
    expect(document.body.innerHTML).not.toContain("/home/sam");
  });

  it("a new browser profile for a bot and a kind of use", async () => {
    const c = vaultCore();
    const { fold } = await vaultFold("More", c);
    fireEvent.click(await within(fold).findByRole("button", { name: "New browser profile" }));
    const form = within(fold).getByRole("group", { name: "New browser profile" });
    fireEvent.change(within(form).getByRole("combobox", { name: "For" }), { target: { value: "scout" } });
    fireEvent.change(within(form).getByRole("combobox", { name: "Used for" }), { target: { value: "business" } });
    fireEvent.click(within(form).getByRole("button", { name: "Make it" }));
    await waitFor(() => { expect(sent(c, "browser.profile.create")).toEqual([{ bot_id: "scout", domain: "business" }]); });
  });

  it("Save a key backup goes straight to a file: never shown, never sent with a request id", async () => {
    const createObjectURL = vi.fn((b: Blob) => (b.size >= 0 ? "blob:x" : ""));
    Object.defineProperty(URL, "createObjectURL", { value: createObjectURL, configurable: true });
    Object.defineProperty(URL, "revokeObjectURL", { value: vi.fn(), configurable: true });
    const c = vaultCore();
    const { fold } = await vaultFold("More", c);
    fireEvent.click(await within(fold).findByRole("button", { name: "Save a key backup" }));
    const form = within(fold).getByRole("group", { name: "Save a key backup" });
    fireEvent.change(within(form).getByLabelText("Recovery PIN"), { target: { value: "482916" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save backup" }));
    await waitFor(() => { expect(createObjectURL).toHaveBeenCalled(); });
    expect(c.seen("vault.recovery.export")).toEqual([{ pin: "482916" }]);
    const blob = createObjectURL.mock.calls[0]?.[0];
    expect(await blob?.text()).toBe("WRAPPED-KEY-BLOB-0001");
    expect(document.body.innerHTML).not.toContain("WRAPPED-KEY-BLOB-0001");
    expect(document.body.innerHTML).not.toContain("482916");
  });

  it("Restore from a key backup confirms, then sends the file and the PIN", async () => {
    const c = vaultCore();
    const { fold } = await vaultFold("More", c);
    fireEvent.click(await within(fold).findByRole("button", { name: "Restore from a key backup" }));
    const form = within(fold).getByRole("group", { name: "Restore from a key backup" });
    const file = new File(["WRAPPED-KEY-BLOB-0001"], "cindro-vault-key.txt", { type: "text/plain" });
    fireEvent.change(within(form).getByLabelText("Key backup file"), { target: { files: [file] } });
    fireEvent.change(within(form).getByLabelText("Recovery PIN"), { target: { value: "482916" } });
    fireEvent.click(within(form).getByRole("button", { name: "Restore" }));
    expect(await within(fold).findByText("This will: replace the vault's key with the one in this backup. Passwords saved since it was made can't be opened.")).toBeInTheDocument();
    expect(c.seen("vault.recovery.restore")).toEqual([]);
    fireEvent.click(within(fold).getByRole("button", { name: "Restore it" }));
    await waitFor(() => { expect(sent(c, "vault.recovery.restore")).toEqual([{ blob: "WRAPPED-KEY-BLOB-0001", pin: "482916" }]); });
  });
});

describe("no secret is ever kept", () => {
  it("typed secrets never reach the page, local storage, the outbox or a log", async () => {
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((k) => vi.spyOn(console, k));
    const c = vaultCore();
    const t = await openTile("safety", c);
    const vault = await open(t.panel, "Vault");
    const keys = await open(vault, "Keys");
    fireEvent.click(await within(keys).findByRole("button", { name: "Add Gemini key" }));
    fireEvent.change(within(keys).getByLabelText("Gemini key"), { target: { value: "SECRET-KEY-9" } });
    fireEvent.click(within(within(keys).getByRole("group", { name: "Add Gemini key" })).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(c.seen("settings.set")).toHaveLength(1); });
    const pin = await open(vault, "Recovery PIN");
    fireEvent.change(within(pin).getByLabelText("New PIN"), { target: { value: "90817263" } });
    fireEvent.change(within(pin).getByLabelText("New PIN again"), { target: { value: "90817263" } });
    fireEvent.click(within(pin).getByRole("button", { name: "Save PIN" }));
    await waitFor(() => { expect(c.seen("recovery_pin.set")).toHaveLength(1); });
    for (const secret of ["SECRET-KEY-9", "90817263"]) {
      expect(document.body.innerHTML).not.toContain(secret);
      expect(JSON.stringify(Object.entries(localStorage))).not.toContain(secret);
      for (const spy of logs) expect(JSON.stringify(spy.mock.calls)).not.toContain(secret);
    }
  });
});
