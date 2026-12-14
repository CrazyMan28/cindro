/**
 * P07: Settings › Safety › Vault. One section with folds: Keys, Sign-ins, Passwords, Recovery PIN
 * and More (browser profiles, key backup). Secrets go from a SecureField to Core once, in a secure
 * call, and are never on the page, in a store, in the query cache, in the outbox or in a log.
 */
import { act, fireEvent, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { roleLink, sent } from "../../../../tests/unit/harness/connectedCore";
import { held } from "../../../../tests/unit/harness/safetyCore";
import { LOCAL, openTile, PROFILE, SYNCED, vaultCore } from "../../../../tests/unit/harness/vaultCore";
import { FakeLink } from "../../../protocol/link/FakeLink";
import { memoryStore } from "../../../protocol/outbox";
import type { Services } from "../../../services/services";

/** Every set of services the app made, so a test can look inside its stores. */
const made = vi.hoisted(() => ({ services: [] as unknown[] }));
vi.mock("../../../services/services", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../../../services/services")>();
  return {
    ...mod,
    createServices: (...args: Parameters<typeof mod.createServices>) => {
      const s = mod.createServices(...args);
      made.services.push(s);
      return s;
    },
  };
});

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

/** The list item that holds `text`. */
const itemWith = (list: HTMLElement, text: RegExp) => {
  const li = within(list).getAllByRole("listitem").find((x) => text.test(x.textContent));
  if (!li) throw new Error(`no item with ${String(text)}`);
  return li;
};

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
  made.services.length = 0;
});

describe("Vault (P07) opens short", () => {
  it("is one line in Safety; open, it shows its folds, each one line, nothing unfolded", async () => {
    const { panel } = await openTile("safety", vaultCore());
    const vault = await region(panel, "Vault");
    expect(await within(vault).findByText("2 keys · ChatGPT and Claude signed in")).toBeInTheDocument();
    fireEvent.click(within(vault).getByRole("button", { name: "Open Vault" }));
    for (const [name, line] of [
      ["Keys", "2 saved"],
      ["Sign-ins", "ChatGPT and Claude signed in"],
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

  it("the Vault line comes from Core's health check: it asks for nobody's ChatGPT account while the Vault is closed", async () => {
    const c = vaultCore();
    c.handle("auth.health", () => ({ claude: { ok: true, detail: "" }, _checked_at: 1 }));
    const { panel } = await openTile("safety", c);
    const vault = await region(panel, "Vault");
    expect(await within(vault).findByText("2 keys · Claude signed in")).toBeInTheDocument();
    expect(c.seen("auth.chatgpt.status")).toEqual([]);
  });

  it("a Core that can't say what's in the vault says so, with Try again (not 'still loading')", async () => {
    const c = vaultCore();
    c.handle("settings.get", () => ({ error: { code: "unavailable", message: "settings store down" } }));
    const { panel } = await openTile("safety", c);
    const vault = await region(panel, "Vault");
    expect(await within(vault).findByText("Couldn't read the vault from Cindro Core.")).toBeInTheDocument();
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
  it("lists the saved keys by name, and one Add a key for the rest", async () => {
    const { fold } = await vaultFold("Keys");
    const list = await within(fold).findByRole("list", { name: "Keys" });
    const items = within(list).getAllByRole("listitem").map((li) => li.textContent);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatch(/OpenAI.*Saved/);
    expect(items[1]).toMatch(/Anthropic.*Saved/);
    expect(within(list).getByRole("button", { name: "Replace OpenAI key" })).toBeInTheDocument();
    expect(within(list).getByRole("button", { name: "Remove OpenAI key" })).toBeInTheDocument();
    expect(within(fold).queryByText(/Gemini/)).toBeNull();
    fireEvent.click(within(fold).getByRole("button", { name: "Add a key" }));
    const which = within(fold).getByRole("radiogroup", { name: "Which service" });
    const names = within(which).getAllByRole("radio").map((r) => r.getAttribute("aria-label") ?? r.closest("label")?.textContent);
    expect(names).toEqual(["Gemini", "Mistral", "xAI", "DeepSeek", "Ollama", "Codex", "Claude"]);
  });

  it("Add sends the key once, in a secure call, and clears the field", async () => {
    const c = vaultCore();
    const t = await openTile("safety", c);
    const call = spyCall(t.link);
    const vault = await open(t.panel, "Vault");
    const fold = await open(vault, "Keys");
    fireEvent.click(await within(fold).findByRole("button", { name: "Add a key" }));
    const form = within(fold).getByRole("group", { name: "Add a key" });
    fireEvent.click(within(form).getByRole("radio", { name: "Gemini" }));
    const field = within(form).getByLabelText("Gemini key");
    fireEvent.change(field, { target: { value: "AIza-SECRET-1" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(sent(c, "settings.set")).toEqual([{ patch: { api_keys: { gemini: "AIza-SECRET-1" } } }]); });
    expect(field).toHaveValue("");
    expect(call).toHaveBeenCalledWith("settings.set", expect.anything(), expect.objectContaining({ secure: true }));
    expect(await within(fold).findByRole("status")).toHaveTextContent("Saved");
    expect(document.body.innerHTML).not.toContain("AIza-SECRET-1");
    await waitFor(() => { expect(c.seen("settings.get").length).toBeGreaterThan(1); });
  });

  it("a held key change waits for your OK in that key's own row, then says Saved", async () => {
    const c = vaultCore();
    c.handle("settings.set", () => held("a-key"));
    const { fold } = await vaultFold("Keys", c);
    const list = await within(fold).findByRole("list", { name: "Keys" });
    fireEvent.click(within(list).getByRole("button", { name: "Replace OpenAI key" }));
    const form = within(fold).getByRole("group", { name: "Replace OpenAI key" });
    fireEvent.change(within(form).getByLabelText("OpenAI key"), { target: { value: "sk-NEW" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(within(itemWith(list, /OpenAI/)).getByRole("status")).toHaveTextContent("Waiting for your OK"); });
    expect(within(itemWith(list, /Anthropic/)).queryByRole("status")).toBeNull();
    act(() => { c.emit("security.configuration_applied", { approval_id: "a-key", method: "settings.set", ok: true, error: "" }); });
    await waitFor(() => { expect(within(itemWith(list, /OpenAI/)).getByRole("status")).toHaveTextContent("Saved"); });
  });

  it("a refused key says why in its row, with Try again (the field comes back empty)", async () => {
    const c = vaultCore();
    c.handle("settings.set", () => ({ error: { code: "bad_request", message: "That key was refused by Mistral." } }));
    const { fold } = await vaultFold("Keys", c);
    fireEvent.click(await within(fold).findByRole("button", { name: "Add a key" }));
    const form = within(fold).getByRole("group", { name: "Add a key" });
    fireEvent.click(within(form).getByRole("radio", { name: "Mistral" }));
    fireEvent.change(within(form).getByLabelText("Mistral key"), { target: { value: "mk-1" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    const list = await within(fold).findByRole("list", { name: "Keys" });
    await waitFor(() => { expect(within(itemWith(list, /Mistral/)).getByRole("status")).toHaveTextContent(/refused/); });
    fireEvent.click(within(itemWith(list, /Mistral/)).getByRole("button", { name: "Try the Mistral key again" }));
    expect(within(fold).getByLabelText("Mistral key")).toHaveValue("");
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

  it("signing out after a sign-in never starts a new sign-in by itself", async () => {
    const c = vaultCore();
    let signedIn = false;
    c.handle("auth.chatgpt.status", () => (signedIn ? { signed_in: true, email: "sam@x.com", plan: "plus" } : { signed_in: false }));
    const { fold } = await vaultFold("Sign-ins", c);
    fireEvent.click(await within(fold).findByRole("button", { name: "Sign in to ChatGPT" }));
    expect(await within(fold).findByText("ABCD-1234")).toBeInTheDocument();
    signedIn = true;
    act(() => { c.emit("auth.chatgpt.login", { loginId: "L1", success: true }); });
    expect(await within(fold).findByText("Signed in as sam@x.com · plus")).toBeInTheDocument();
    signedIn = false;
    fireEvent.click(within(fold).getByRole("button", { name: "Sign out of ChatGPT" }));
    act(() => { c.emit("auth.chatgpt.login", {}); });
    expect(await within(fold).findByRole("button", { name: "Sign in to ChatGPT" })).toBeInTheDocument();
    expect(within(fold).queryByText("ABCD-1234")).toBeNull();
    expect(c.seen("auth.chatgpt.login")).toHaveLength(1);
  });

  it("a ChatGPT sign-in Core's health check says is broken offers Sign in again", async () => {
    const c = vaultCore();
    c.handle("auth.chatgpt.status", () => ({ signed_in: false }));
    c.handle("auth.health", () => ({ codex: { ok: false, detail: "not signed in — run codex login" }, claude: { ok: true, detail: "" }, _checked_at: 1 }));
    const { fold } = await vaultFold("Sign-ins", c);
    expect(await within(fold).findByText("ChatGPT needs signing in again.")).toBeInTheDocument();
    fireEvent.click(within(fold).getByRole("button", { name: "Sign in to ChatGPT again" }));
    expect(await within(fold).findByText("ABCD-1234")).toBeInTheDocument();
    expect(fold.textContent).not.toMatch(/codex login/);
  });

  it("a ChatGPT account Core can't read says it can't tell, not 'Not signed in'", async () => {
    const c = vaultCore();
    c.handle("auth.chatgpt.status", () => ({ error: { code: "unavailable", message: "Codex app-server exited" } }));
    const { fold } = await vaultFold("Sign-ins", c);
    const chatgpt = await region(fold, "ChatGPT");
    expect(await within(chatgpt).findByText("Can't tell from here")).toBeInTheDocument();
    expect(within(chatgpt).queryByText("Not signed in")).toBeNull();
  });

  it("Claude: signed in from Core's health has no Sign in button", async () => {
    const { fold } = await vaultFold("Sign-ins");
    const claude = await region(fold, "Claude");
    expect(await within(claude).findByText("Signed in")).toBeInTheDocument();
    expect(within(claude).queryByRole("button", { name: /Sign in to Claude/ })).toBeNull();
  });

  it("Claude: Core's health can't tell, so the app doesn't claim either way", async () => {
    const c = vaultCore();
    c.handle("auth.health", () => ({ claude: { ok: true, unknown: true, detail: "" }, _checked_at: 1 }));
    const { fold } = await vaultFold("Sign-ins", c);
    const claude = await region(fold, "Claude");
    expect(await within(claude).findByText("Can't tell from here")).toBeInTheDocument();
    expect(within(claude).queryByText("Not signed in")).toBeNull();
  });

  it("Claude broken, on Core's own computer: Sign in again says Claude Code signs in on this computer", async () => {
    const c = vaultCore();
    c.handle("auth.health", () => ({ claude: { ok: false, detail: "expired" }, _checked_at: 1 }));
    const { fold } = await vaultFold("Sign-ins", c);
    expect(await within(fold).findByText("Claude needs signing in again.")).toBeInTheDocument();
    fireEvent.click(within(fold).getByRole("button", { name: "Sign in to Claude again" }));
    expect(await within(fold).findByText("Claude signs in through Claude Code on this computer.")).toBeInTheDocument();
    expect(within(fold).getByRole("button", { name: "Ask Cindro to help" })).toBeInTheDocument();
  });

  it("Claude from a paired computer says it signs in on Cindro Core's own computer", async () => {
    const c = vaultCore();
    c.handle("auth.health", () => ({ claude: { ok: false, detail: "expired" }, _checked_at: 1 }));
    const { fold } = await vaultFold("Sign-ins", c, roleLink(c, "client"));
    fireEvent.click(await within(fold).findByRole("button", { name: "Sign in to Claude again" }));
    expect(await within(fold).findByText("Claude signs in on Cindro Core's own computer, not from here.")).toBeInTheDocument();
    expect(within(fold).getByRole("button", { name: "Ask Cindro to help" })).toBeInTheDocument();
  });

  it("Claude on a Core server: Core answers before the page exists; the link comes by event; Signed in only once Core says it worked", async () => {
    const c = vaultCore();
    c.handle("auth.health", () => ({ server_claude: { ok: false, detail: "" }, _checked_at: 1 }));
    c.handle("auth.claude.login", () => ({ login_id: "CL1", running: true, url: "", awaiting_code: false }));
    c.handle("auth.claude.code", () => ({ login_id: "CL1", running: true, url: "https://claude.ai/oauth/authorize?x=1", awaiting_code: true }));
    const t = await openTile("safety", c);
    const call = spyCall(t.link);
    const fold = await open(await open(t.panel, "Vault"), "Sign-ins");
    fireEvent.click(await within(fold).findByRole("button", { name: "Sign in to Claude again" }));
    expect(await within(fold).findByText("Opening Claude's sign-in page…")).toBeInTheDocument();
    expect(within(fold).queryByText(/needs signing in again|didn't sign in/)).toBeNull();
    expect(within(fold).queryByRole("link")).toBeNull();
    act(() => { c.emit("auth.claude.login", { login_id: "CL1", running: true, url: "https://claude.ai/oauth/authorize?x=1", awaiting_code: true }); });
    expect(await within(fold).findByRole("link", { name: "Open Claude's sign-in page" })).toHaveAttribute("href", "https://claude.ai/oauth/authorize?x=1");
    const field = within(fold).getByLabelText("Code from Claude");
    fireEvent.change(field, { target: { value: "code_ABCDEFGH" } });
    fireEvent.click(within(fold).getByRole("button", { name: "Finish signing in" }));
    await waitFor(() => { expect(c.seen("auth.claude.code")).toEqual([{ login_id: "CL1", code: "code_ABCDEFGH" }]); });
    expect(field).toHaveValue("");
    expect(call).toHaveBeenCalledWith("auth.claude.code", expect.anything(), expect.objectContaining({ secure: true }));
    expect(await within(fold).findByText("Checking the code…")).toBeInTheDocument();
    expect(within(fold).queryByText("Signed in to Claude.")).toBeNull();
    act(() => { c.emit("auth.claude.login", { login_id: "CL1", running: false, url: "", awaiting_code: false, done: true, success: true, detail: "signed in" }); });
    expect(await within(fold).findByText("Signed in to Claude.")).toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain("code_ABCDEFGH");
  });

  it("Claude on a Core server: if the event is missed, the link still shows (read again while starting)", async () => {
    const c = vaultCore();
    c.handle("auth.health", () => ({ _checked_at: 1 }));
    c.handle("auth.claude.login", () => ({ login_id: "CL2", running: true, url: "", awaiting_code: false }));
    c.handle("auth.claude.status", () => ({ login_id: "CL2", running: true, url: "https://claude.ai/oauth/authorize?y=2", awaiting_code: true }));
    const { fold } = await vaultFold("Sign-ins", c);
    fireEvent.click(await within(fold).findByRole("button", { name: "Sign in to Claude" }));
    await waitFor(() => { expect(within(fold).getByRole("link", { name: "Open Claude's sign-in page" })).toHaveAttribute("href", "https://claude.ai/oauth/authorize?y=2"); }, { timeout: 4000 });
  });

  it("Claude on a Core server: a sign-in that fails says so; Cancel stops one that's open", async () => {
    const c = vaultCore();
    c.handle("auth.health", () => ({ _checked_at: 1 }));
    c.handle("auth.claude.login", () => ({ login_id: "CL3", running: true, url: "https://claude.ai/oauth/authorize?z=3", awaiting_code: true }));
    c.handle("auth.claude.cancel", () => ({ login_id: "CL3", running: false, url: "", awaiting_code: false }));
    const { fold } = await vaultFold("Sign-ins", c);
    fireEvent.click(await within(fold).findByRole("button", { name: "Sign in to Claude" }));
    fireEvent.click(await within(fold).findByRole("button", { name: "Cancel signing in to Claude" }));
    await waitFor(() => { expect(c.seen("auth.claude.cancel")).toEqual([{ login_id: "CL3" }]); });
    expect(await within(fold).findByRole("button", { name: "Sign in to Claude" })).toBeInTheDocument();
    fireEvent.click(within(fold).getByRole("button", { name: "Sign in to Claude" }));
    await within(fold).findByRole("link", { name: "Open Claude's sign-in page" });
    act(() => { c.emit("auth.claude.login", { login_id: "CL3", running: false, url: "", awaiting_code: false, done: true, success: false, detail: "Claude sign-in stopped: boom" }); });
    expect(await within(fold).findByText("Claude didn't sign in. Try again.")).toBeInTheDocument();
    expect(fold.textContent).not.toMatch(/boom/);
  });
});

describe("Passwords", () => {
  it("lists each site with its login style; a Vaultwarden one is set in Vaultwarden", async () => {
    const { fold } = await vaultFold("Passwords");
    const list = await within(fold).findByRole("list", { name: "Passwords" });
    expect(within(list).getByText("shop.example.com")).toBeInTheDocument();
    const sw = within(list).getByRole("switch", { name: "Log in by itself on shop.example.com" });
    expect(sw).toHaveAttribute("aria-checked", "false");
    // The switch says what it does where you can see it.
    expect(within(itemWith(list, /shop\.example\.com/)).getByText("Log in by itself")).toBeInTheDocument();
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

  it("Add a password sends it once, securely, with the style chosen, and it never stays on the page", async () => {
    const c = vaultCore();
    const t = await openTile("safety", c);
    const call = spyCall(t.link);
    const fold = await open(await open(t.panel, "Vault"), "Passwords");
    fireEvent.click(await within(fold).findByRole("button", { name: "Add a password" }));
    const form = within(fold).getByRole("group", { name: "Add a password" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Site address" }), { target: { value: "https://mail.example.com" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "Username" }), { target: { value: "sam" } });
    const field = within(form).getByLabelText("Password");
    fireEvent.change(field, { target: { value: "hunter2-SECRET" } });
    fireEvent.click(within(form).getByRole("switch", { name: "Log in by itself" }));
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(sent(c, "vault.add")).toEqual([{ origin: "https://mail.example.com", username: "sam", password: "hunter2-SECRET", mode: "auto" }]);
    });
    expect(field).toHaveValue("");
    expect(call).toHaveBeenCalledWith("vault.add", expect.anything(), expect.objectContaining({ secure: true }));
    expect(document.body.innerHTML).not.toContain("hunter2-SECRET");
  });

  it("an address without http(s) is caught before the password leaves its field", async () => {
    const c = vaultCore();
    const { fold } = await vaultFold("Passwords", c);
    fireEvent.click(await within(fold).findByRole("button", { name: "Add a password" }));
    const form = within(fold).getByRole("group", { name: "Add a password" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Site address" }), { target: { value: "mail.example.com" } });
    const field = within(form).getByLabelText("Password");
    fireEvent.change(field, { target: { value: "pw-KEEP" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await within(form).findByText("Start the address with https:// or http://.")).toBeInTheDocument();
    expect(field).toHaveValue("pw-KEEP");
    expect(c.seen("vault.add")).toEqual([]);
  });

  it("a locked vault says so, why, and offers help", async () => {
    const c = vaultCore();
    c.handle("vault.list", () => ({ entries: [], open: false }));
    const { fold } = await vaultFold("Passwords", c);
    expect((await within(fold).findAllByText("The vault is locked.")).length).toBeGreaterThan(0);
    expect(within(fold).getByText("Cindro Core opens it when it starts. If it stays locked, ask Cindro.")).toBeInTheDocument();
    expect(within(fold).getByRole("button", { name: "Ask Cindro to help" })).toBeInTheDocument();
  });

  it("a vault Core can't read is not 'locked': it says so with Try again", async () => {
    const c = vaultCore();
    c.handle("vault.list", () => ({ error: { code: "forbidden", message: "no" } }));
    const { vault } = await vaultFold("Keys", c);
    const pw = await region(vault, "Passwords");
    expect(await within(pw).findByText("Couldn't read the passwords.")).toBeInTheDocument();
    expect(within(pw).queryByText("The vault is locked.")).toBeNull();
    expect(within(pw).getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("Vaultwarden: connected shows Sync now and what it changed", async () => {
    const c = vaultCore();
    const { fold } = await vaultFold("Passwords", c);
    const vw = await region(fold, "Vaultwarden");
    expect(within(vw).getByText("Connected · 1 password")).toBeInTheDocument();
    expect(within(vw).queryByRole("button", { name: "Connect Vaultwarden" })).toBeNull();
    fireEvent.click(within(vw).getByRole("button", { name: "Sync now" }));
    expect(await within(vw).findByText("Added 2, updated 1, removed 0.")).toBeInTheDocument();
  });

  it("Vaultwarden from nothing: Connect sends its three secrets securely, then syncs at once", async () => {
    const c = vaultCore();
    let synced = false;
    c.handle("vault.list", () => ({ entries: synced ? [LOCAL, SYNCED] : [LOCAL], open: true }));
    c.handle("vault.vaultwarden.sync", () => {
      synced = true;
      return { added: 1, updated: 0, removed: 0 };
    });
    const t = await openTile("safety", c);
    const call = spyCall(t.link);
    const fold = await open(await open(t.panel, "Vault"), "Passwords");
    const vw = await region(fold, "Vaultwarden");
    expect(within(vw).getByText("Not connected")).toBeInTheDocument();
    fireEvent.click(within(vw).getByRole("button", { name: "Connect Vaultwarden" }));
    const form = within(vw).getByRole("group", { name: "Connect Vaultwarden" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Server address" }), { target: { value: "https://vw.example.com" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "Collection" }), { target: { value: "col-1" } });
    const secrets = ["Client ID", "Client secret", "Master password"].map((l) => within(form).getByLabelText(l));
    fireEvent.change(secrets[0] as HTMLElement, { target: { value: "user.ID-SECRET" } });
    fireEvent.change(secrets[1] as HTMLElement, { target: { value: "CS-SECRET" } });
    fireEvent.change(secrets[2] as HTMLElement, { target: { value: "MP-SECRET" } });
    fireEvent.click(within(form).getByRole("button", { name: "Connect" }));
    await waitFor(() => {
      expect(sent(c, "vault.vaultwarden.configure")).toEqual([{ server: "https://vw.example.com", collection_id: "col-1", client_id: "user.ID-SECRET", client_secret: "CS-SECRET", master_password: "MP-SECRET" }]);
    });
    for (const f of secrets) expect(f).toHaveValue("");
    expect(call).toHaveBeenCalledWith("vault.vaultwarden.configure", expect.anything(), expect.objectContaining({ secure: true }));
    await waitFor(() => { expect(c.seen("vault.vaultwarden.sync")).toHaveLength(1); });
    expect(await within(vw).findByText("Added 1, updated 0, removed 0.")).toBeInTheDocument();
    expect(await within(vw).findByText("Connected · 1 password")).toBeInTheDocument();
    expect(within(vw).getByRole("button", { name: "Sync now" })).toBeInTheDocument();
    for (const s of ["user.ID-SECRET", "CS-SECRET", "MP-SECRET"]) expect(document.body.innerHTML).not.toContain(s);
  });

  it("Vaultwarden not connected still offers Sync now; Core's 'configure first' reads in plain words", async () => {
    const c = vaultCore();
    c.handle("vault.list", () => ({ entries: [LOCAL], open: true }));
    c.handle("vault.vaultwarden.sync", () => ({ error: { code: "bad_request", message: "configure Vaultwarden first" } }));
    const { fold } = await vaultFold("Passwords", c);
    const vw = await region(fold, "Vaultwarden");
    fireEvent.click(within(vw).getByRole("button", { name: "Sync now" }));
    expect(await within(vw).findByText("Connect Vaultwarden first.")).toBeInTheDocument();
  });

  it("Vaultwarden: a server address that isn't https:// is caught before the secrets leave their fields", async () => {
    const c = vaultCore();
    c.handle("vault.list", () => ({ entries: [LOCAL], open: true }));
    const { fold } = await vaultFold("Passwords", c);
    const vw = await region(fold, "Vaultwarden");
    fireEvent.click(within(vw).getByRole("button", { name: "Connect Vaultwarden" }));
    const form = within(vw).getByRole("group", { name: "Connect Vaultwarden" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Server address" }), { target: { value: "http://vw.example.com" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "Collection" }), { target: { value: "col-1" } });
    for (const l of ["Client ID", "Client secret", "Master password"]) fireEvent.change(within(form).getByLabelText(l), { target: { value: `${l}-KEEP` } });
    fireEvent.click(within(form).getByRole("button", { name: "Connect" }));
    expect(await within(form).findByText("The server address must start with https://.")).toBeInTheDocument();
    for (const l of ["Client ID", "Client secret", "Master password"]) expect(within(form).getByLabelText(l)).toHaveValue(`${l}-KEEP`);
    expect(c.seen("vault.vaultwarden.configure")).toEqual([]);
  });

  it("Vaultwarden's hint names no field Core uses", async () => {
    const { fold } = await vaultFold("Passwords");
    const vw = await region(fold, "Vaultwarden");
    expect(vw.textContent).not.toMatch(/cindro_mode|_/);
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
    expect(within(form).getByLabelText("New PIN")).toHaveValue("");
    expect(within(form).getByLabelText("New PIN again")).toHaveValue("");
    expect(call).toHaveBeenCalledWith("recovery_pin.set", expect.anything(), expect.objectContaining({ secure: true }));
    expect(document.body.innerHTML).not.toContain("482916");
    await waitFor(() => { expect(c.seen("recovery_pin.status").length).toBeGreaterThan(1); });
  });

  // The wait lives in the app's store (P06) with nothing of the PIN, so a fold switch keeps it.
  it("a held PIN still waits for your OK after Keys opens and it opens again, and holds no PIN", async () => {
    const c = vaultCore();
    c.handle("recovery_pin.set", () => held("a-pin"));
    const { vault, fold: pin } = await vaultFold("Recovery PIN", c);
    const form = await within(pin).findByRole("group", { name: "Set a recovery PIN" });
    fireEvent.change(within(form).getByLabelText("New PIN"), { target: { value: "482916" } });
    fireEvent.change(within(form).getByLabelText("New PIN again"), { target: { value: "482916" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save PIN" }));
    await waitFor(() => { expect(within(pin).getByRole("status")).toHaveTextContent("Waiting for your OK"); });
    await open(vault, "Keys");
    await waitFor(() => { expect(within(pin).queryByRole("group", { name: "Set a recovery PIN" })).toBeNull(); });
    fireEvent.click(within(pin).getByRole("button", { name: "Open Recovery PIN" }));
    await waitFor(() => { expect(within(pin).getByRole("status")).toHaveTextContent("Waiting for your OK"); });
    expect(c.seen("recovery_pin.set")).toHaveLength(1);
    expect(document.body.innerHTML).not.toContain("482916");
    for (const s of made.services as Services[]) expect(dump(s.app.getState())).not.toContain("482916");
    act(() => { c.emit("security.configuration_applied", { approval_id: "a-pin", method: "recovery_pin.set", ok: true, error: "" }); });
    await waitFor(() => { expect(within(pin).getByRole("status")).toHaveTextContent("Saved"); });
  });

  it("Change sends the current PIN too", async () => {
    const c = vaultCore();
    c.handle("recovery_pin.status", () => ({ set: true, locked_until: 0, usable: true, approval_phones: [] }));
    const { vault } = await vaultFold("Keys", c);
    const pin = await region(vault, "Recovery PIN");
    expect(await within(pin).findByText("Set")).toBeInTheDocument();
    fireEvent.click(within(pin).getByRole("button", { name: "Open Recovery PIN" }));
    const form = await within(pin).findByRole("group", { name: "Change the recovery PIN" });
    fireEvent.change(within(form).getByLabelText("Current PIN"), { target: { value: "111111" } });
    fireEvent.change(within(form).getByLabelText("New PIN"), { target: { value: "222222" } });
    fireEvent.change(within(form).getByLabelText("New PIN again"), { target: { value: "222222" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save PIN" }));
    await waitFor(() => { expect(sent(c, "recovery_pin.set")).toEqual([{ pin: "222222", current_pin: "111111" }]); });
  });

  it("an exposed computer with no phone and no PIN says to set it from the phone, with help", async () => {
    const c = vaultCore();
    c.handle("recovery_pin.set", () => ({ error: { code: "independent_authorization_required", message: "x" } }));
    const { fold } = await vaultFold("Recovery PIN", c);
    const form = await within(fold).findByRole("group", { name: "Set a recovery PIN" });
    fireEvent.change(within(form).getByLabelText("New PIN"), { target: { value: "482916" } });
    fireEvent.change(within(form).getByLabelText("New PIN again"), { target: { value: "482916" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save PIN" }));
    expect(await within(fold).findByText("Set it from your phone first.")).toBeInTheDocument();
    expect(within(fold).getByRole("button", { name: "Ask Cindro to help" })).toBeInTheDocument();
  });

  it("locked on a computer with no phone (usable): the line and the fold say until when, and the form waits", async () => {
    const c = vaultCore();
    const until = Date.now() + 30 * 60_000;
    c.handle("recovery_pin.status", () => ({ set: true, locked_until: until, usable: true, approval_phones: [] }));
    const { vault } = await vaultFold("Keys", c);
    const pin = await region(vault, "Recovery PIN");
    expect(await within(pin).findByText(/^Locked until /)).toBeInTheDocument();
    fireEvent.click(within(pin).getByRole("button", { name: "Open Recovery PIN" }));
    expect(await within(pin).findByText(/^Too many wrong PINs\. You can try again at /)).toBeInTheDocument();
    expect(within(pin).queryByRole("button", { name: "Save PIN" })).toBeNull();
  });

  it("a lock that has run out is not shown (Core keeps the old time until a right PIN)", async () => {
    const c = vaultCore();
    c.handle("recovery_pin.status", () => ({ set: true, locked_until: Date.now() - 60_000, usable: false, approval_phones: [{ device_id: "d1", biometric: true }] }));
    const { vault } = await vaultFold("Keys", c);
    const pin = await region(vault, "Recovery PIN");
    expect(await within(pin).findByText("Set")).toBeInTheDocument();
    expect(within(pin).queryByText(/Locked/)).toBeNull();
  });

  it("a phone with approval keys (fingerprint or not) says what the PIN is still for", async () => {
    const c = vaultCore();
    c.handle("recovery_pin.status", () => ({ set: true, locked_until: 0, usable: false, approval_phones: [{ device_id: "d1", biometric: false }] }));
    const { fold } = await vaultFold("Recovery PIN", c);
    expect(await within(fold).findByText("Your phone OKs changes; the PIN still unlocks the key backup.")).toBeInTheDocument();
  });

  it("a wrong current PIN reads the status again, so a new lock shows at once", async () => {
    const c = vaultCore();
    let locked = 0;
    c.handle("recovery_pin.status", () => ({ set: true, locked_until: locked, usable: true, approval_phones: [] }));
    c.handle("recovery_pin.set", () => {
      locked = Date.now() + 30 * 60_000;
      return { error: { code: "bad_request", message: "the current recovery PIN is wrong" } };
    });
    const { fold } = await vaultFold("Recovery PIN", c);
    const form = await within(fold).findByRole("group", { name: "Change the recovery PIN" });
    fireEvent.change(within(form).getByLabelText("Current PIN"), { target: { value: "000000" } });
    fireEvent.change(within(form).getByLabelText("New PIN"), { target: { value: "222222" } });
    fireEvent.change(within(form).getByLabelText("New PIN again"), { target: { value: "222222" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save PIN" }));
    expect(await within(fold).findByText(/^Too many wrong PINs/)).toBeInTheDocument();
  });
});

describe("More", () => {
  it("browser profiles: whose each is, who shares it (changed in a picker), remove after confirming", async () => {
    const c = vaultCore();
    const { fold } = await vaultFold("More", c);
    const list = await within(fold).findByRole("list", { name: "Browser profiles" });
    expect(within(list).getByText("Scout's browser · School")).toBeInTheDocument();
    expect(within(list).getByText("Not shared")).toBeInTheDocument();
    expect(within(list).queryByRole("switch")).toBeNull();
    expect(within(list).queryByRole("checkbox")).toBeNull();
    fireEvent.click(within(list).getByRole("button", { name: "Change who shares Scout's browser" }));
    const picker = within(list).getByRole("group", { name: "Share with" });
    fireEvent.click(within(picker).getByRole("checkbox", { name: "Share Scout's browser with Cindro" }));
    await waitFor(() => { expect(sent(c, "browser.profile.share")).toEqual([{ id: PROFILE.id, bot_id: "exec", on: true }]); });
    fireEvent.click(within(list).getByRole("button", { name: "Remove Scout's browser" }));
    expect(within(fold).getByText("This will: delete Scout's browser and everything it keeps (sign-ins, history).")).toBeInTheDocument();
    fireEvent.click(within(fold).getByRole("button", { name: "Remove" }));
    await waitFor(() => { expect(sent(c, "browser.profile.remove")).toEqual([{ id: PROFILE.id }]); });
    expect(document.body.innerHTML).not.toContain("/home/sam");
  });

  it("a shared profile names who shares it", async () => {
    const c = vaultCore();
    c.handle("browser.profile.list", () => ({ profiles: [{ ...PROFILE, shared_with: ["exec"] }] }));
    const { fold } = await vaultFold("More", c);
    const list = await within(fold).findByRole("list", { name: "Browser profiles" });
    expect(within(list).getByText("Shared with Cindro")).toBeInTheDocument();
  });

  it("a new browser profile for a bot and a kind of use", async () => {
    const c = vaultCore();
    const { fold } = await vaultFold("More", c);
    fireEvent.click(await within(fold).findByRole("button", { name: "New browser profile" }));
    const form = within(fold).getByRole("group", { name: "New browser profile" });
    fireEvent.change(within(form).getByRole("combobox", { name: "For" }), { target: { value: "scout" } });
    fireEvent.click(within(form).getByRole("radio", { name: "Business" }));
    fireEvent.click(within(form).getByRole("button", { name: "Make it" }));
    await waitFor(() => { expect(sent(c, "browser.profile.create")).toEqual([{ bot_id: "scout", domain: "business" }]); });
  });

  it("a new browser profile made before the bots load still goes to the bot it shows", async () => {
    const c = vaultCore();
    const { fold } = await vaultFold("More", c);
    fireEvent.click(await within(fold).findByRole("button", { name: "New browser profile" }));
    const form = within(fold).getByRole("group", { name: "New browser profile" });
    const shown = within(form).getByRole<HTMLSelectElement>("combobox", { name: "For" }).value;
    fireEvent.click(within(form).getByRole("button", { name: "Make it" }));
    await waitFor(() => { expect(sent(c, "browser.profile.create")).toEqual([{ bot_id: shown, domain: "personal" }]); });
  });

  it("no recovery PIN: the key backup says it needs one first and opens the PIN", async () => {
    const c = vaultCore();
    const { vault, fold } = await vaultFold("More", c);
    expect(await within(fold).findByText("A key backup opens with your recovery PIN. Set one first.")).toBeInTheDocument();
    expect(within(fold).queryByRole("button", { name: "Save a key backup" })).toBeNull();
    fireEvent.click(within(fold).getByRole("button", { name: "Set a recovery PIN" }));
    const pin = await region(vault, "Recovery PIN");
    expect(await within(pin).findByRole("group", { name: "Set a recovery PIN" })).toBeInTheDocument();
  });

  it("Save a key backup goes straight to a file: never shown, never sent with a request id; the PIN is read again", async () => {
    const createObjectURL = vi.fn((b: Blob) => (b.size >= 0 ? "blob:x" : ""));
    Object.defineProperty(URL, "createObjectURL", { value: createObjectURL, configurable: true });
    Object.defineProperty(URL, "revokeObjectURL", { value: vi.fn(), configurable: true });
    const c = vaultCore();
    c.handle("recovery_pin.status", () => ({ set: true, locked_until: 0, usable: true, approval_phones: [] }));
    const { fold } = await vaultFold("More", c);
    fireEvent.click(await within(fold).findByRole("button", { name: "Save a key backup" }));
    const form = within(fold).getByRole("group", { name: "Save a key backup" });
    const field = within(form).getByLabelText("Recovery PIN");
    fireEvent.change(field, { target: { value: "482916" } });
    const before = c.seen("recovery_pin.status").length;
    fireEvent.click(within(form).getByRole("button", { name: "Save backup" }));
    await waitFor(() => { expect(createObjectURL).toHaveBeenCalled(); });
    expect(field).toHaveValue("");
    expect(c.seen("vault.recovery.export")).toEqual([{ pin: "482916" }]);
    const blob = createObjectURL.mock.calls[0]?.[0];
    expect(await blob?.text()).toBe("WRAPPED-KEY-BLOB-0001");
    expect(document.body.innerHTML).not.toContain("WRAPPED-KEY-BLOB-0001");
    expect(document.body.innerHTML).not.toContain("482916");
    await waitFor(() => { expect(c.seen("recovery_pin.status").length).toBeGreaterThan(before); });
  });

  it("Restore from a key backup: a chosen file shows as a chip; it confirms, then sends the file and the PIN", async () => {
    const c = vaultCore();
    const { fold } = await vaultFold("More", c);
    fireEvent.click(await within(fold).findByRole("button", { name: "Restore from a key backup" }));
    const form = within(fold).getByRole("group", { name: "Restore from a key backup" });
    const file = new File(["WRAPPED-KEY-BLOB-0001"], "cindro-vault-key.txt", { type: "text/plain" });
    const input = within(form).getByLabelText("Key backup file");
    // The browser's own file button is never shown: a pill of the app's opens it.
    expect(input).not.toBeVisible();
    expect(within(form).getByRole("button", { name: "Choose a backup file" })).toBeInTheDocument();
    fireEvent.change(input, { target: { files: [file] } });
    expect(within(form).getByText("cindro-vault-key.txt")).toBeInTheDocument();
    expect(within(form).getByRole("button", { name: "Choose another file" })).toBeInTheDocument();
    fireEvent.change(within(form).getByLabelText("Recovery PIN"), { target: { value: "482916" } });
    fireEvent.click(within(form).getByRole("button", { name: "Restore" }));
    expect(await within(fold).findByText("This will: replace the vault's key with the one in this backup. Passwords saved since it was made can't be opened.")).toBeInTheDocument();
    expect(c.seen("vault.recovery.restore")).toEqual([]);
    fireEvent.click(within(fold).getByRole("button", { name: "Restore it" }));
    await waitFor(() => { expect(sent(c, "vault.recovery.restore")).toEqual([{ blob: "WRAPPED-KEY-BLOB-0001", pin: "482916" }]); });
  });
});

/** Everything a value can hide in: objects, arrays, maps and sets (functions skipped). */
function dump(v: unknown, seen = new Set<unknown>()): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean" || typeof v === "bigint") return String(v);
  if (typeof v !== "object" || seen.has(v)) return "";
  seen.add(v);
  if (v instanceof Map) return [...v.entries()].map(([k, x]) => `${dump(k, seen)}=${dump(x, seen)}`).join("|");
  if (v instanceof Set || Array.isArray(v)) return [...(v as Iterable<unknown>)].map((x) => dump(x, seen)).join("|");
  return Object.entries(v).map(([k, x]) => `${k}=${dump(x, seen)}`).join("|");
}

describe("no secret is ever kept", () => {
  it("typed secrets never reach the page, a store, the query cache, local storage, the outbox or a log", async () => {
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((k) => vi.spyOn(console, k));
    const createObjectURL = vi.fn(() => "blob:x");
    Object.defineProperty(URL, "createObjectURL", { value: createObjectURL, configurable: true });
    Object.defineProperty(URL, "revokeObjectURL", { value: vi.fn(), configurable: true });
    const c = vaultCore();
    let pinSet = false;
    c.handle("recovery_pin.status", () => ({ set: pinSet, locked_until: 0, usable: true, approval_phones: [] }));
    c.handle("recovery_pin.set", () => {
      pinSet = true;
      return { ok: true };
    });
    c.handle("auth.health", () => ({ server_claude: { ok: false, detail: "" }, _checked_at: 1 }));
    c.handle("auth.claude.login", () => ({ login_id: "CL1", running: true, url: "https://claude.ai/oauth/authorize?x=1", awaiting_code: true }));
    c.handle("auth.claude.code", () => ({ login_id: "CL1", running: true, url: "", awaiting_code: true }));
    const outbox = memoryStore();
    const link = new FakeLink(c, { outbox });
    const t = await openTile("safety", c, link);
    const vault = await open(t.panel, "Vault");

    // A key.
    const keys = await open(vault, "Keys");
    fireEvent.click(await within(keys).findByRole("button", { name: "Add a key" }));
    const keyForm = within(keys).getByRole("group", { name: "Add a key" });
    fireEvent.click(within(keyForm).getByRole("radio", { name: "Gemini" }));
    fireEvent.change(within(keyForm).getByLabelText("Gemini key"), { target: { value: "SECRET-KEY-9" } });
    fireEvent.click(within(keyForm).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(c.seen("settings.set")).toHaveLength(1); });

    // The recovery PIN.
    const pin = await open(vault, "Recovery PIN");
    fireEvent.change(await within(pin).findByLabelText("New PIN"), { target: { value: "90817263" } });
    fireEvent.change(within(pin).getByLabelText("New PIN again"), { target: { value: "90817263" } });
    fireEvent.click(within(pin).getByRole("button", { name: "Save PIN" }));
    await waitFor(() => { expect(c.seen("recovery_pin.set")).toHaveLength(1); });

    // A password and Vaultwarden's three secrets.
    const pw = await open(vault, "Passwords");
    fireEvent.click(await within(pw).findByRole("button", { name: "Add a password" }));
    const pwForm = within(pw).getByRole("group", { name: "Add a password" });
    fireEvent.change(within(pwForm).getByRole("textbox", { name: "Site address" }), { target: { value: "https://mail.example.com" } });
    fireEvent.change(within(pwForm).getByLabelText("Password"), { target: { value: "PASSWORD-SECRET-3" } });
    fireEvent.click(within(pwForm).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(c.seen("vault.add")).toHaveLength(1); });
    const vw = await region(pw, "Vaultwarden");
    fireEvent.click(within(vw).getByRole("button", { name: /Use a different server|Connect Vaultwarden/ }));
    const vwForm = within(vw).getByRole("group", { name: "Connect Vaultwarden" });
    fireEvent.change(within(vwForm).getByRole("textbox", { name: "Server address" }), { target: { value: "https://vw.example.com" } });
    fireEvent.change(within(vwForm).getByRole("textbox", { name: "Collection" }), { target: { value: "col-1" } });
    fireEvent.change(within(vwForm).getByLabelText("Client ID"), { target: { value: "VW-ID-SECRET-4" } });
    fireEvent.change(within(vwForm).getByLabelText("Client secret"), { target: { value: "VW-CS-SECRET-5" } });
    fireEvent.change(within(vwForm).getByLabelText("Master password"), { target: { value: "VW-MP-SECRET-6" } });
    fireEvent.click(within(vwForm).getByRole("button", { name: "Connect" }));
    await waitFor(() => { expect(c.seen("vault.vaultwarden.configure")).toHaveLength(1); });

    // Claude's code.
    const signIns = await open(vault, "Sign-ins");
    fireEvent.click(await within(signIns).findByRole("button", { name: "Sign in to Claude again" }));
    fireEvent.change(await within(signIns).findByLabelText("Code from Claude"), { target: { value: "CLAUDE-CODE-SECRET-7" } });
    fireEvent.click(within(signIns).getByRole("button", { name: "Finish signing in" }));
    await waitFor(() => { expect(c.seen("auth.claude.code")).toHaveLength(1); });

    // The key backup's PIN (and the backup itself), and a restore's PIN.
    const more = await open(vault, "More");
    fireEvent.click(await within(more).findByRole("button", { name: "Save a key backup" }));
    const backup = within(more).getByRole("group", { name: "Save a key backup" });
    fireEvent.change(within(backup).getByLabelText("Recovery PIN"), { target: { value: "55443322" } });
    fireEvent.click(within(backup).getByRole("button", { name: "Save backup" }));
    await waitFor(() => { expect(createObjectURL).toHaveBeenCalled(); });
    fireEvent.click(within(more).getByRole("button", { name: "Restore from a key backup" }));
    const restore = within(more).getByRole("group", { name: "Restore from a key backup" });
    fireEvent.change(within(restore).getByLabelText("Key backup file"), { target: { files: [new File(["RESTORE-BLOB-8"], "k.txt", { type: "text/plain" })] } });
    fireEvent.change(within(restore).getByLabelText("Recovery PIN"), { target: { value: "66778899" } });
    fireEvent.click(within(restore).getByRole("button", { name: "Restore" }));
    fireEvent.click(await within(more).findByRole("button", { name: "Restore it" }));
    await waitFor(() => { expect(c.seen("vault.recovery.restore")).toHaveLength(1); });

    expect(made.services.length).toBeGreaterThan(0);
    const secrets = ["SECRET-KEY-9", "90817263", "PASSWORD-SECRET-3", "VW-ID-SECRET-4", "VW-CS-SECRET-5", "VW-MP-SECRET-6", "CLAUDE-CODE-SECRET-7", "55443322", "66778899", "WRAPPED-KEY-BLOB-0001", "RESTORE-BLOB-8"];
    const inputs = [...document.querySelectorAll("input")].map((i) => i.value).join("|");
    for (const s of made.services as Services[]) {
      const store = dump(s.app.getState());
      const cache = dump(s.query.getQueryCache().getAll().map((q) => ({ key: q.queryKey, data: q.state.data })));
      const mutations = dump(s.query.getMutationCache().getAll().map((m) => m.state.variables));
      for (const secret of secrets) {
        expect(store, `store holds ${secret}`).not.toContain(secret);
        expect(cache, `query cache holds ${secret}`).not.toContain(secret);
        expect(mutations, `mutations hold ${secret}`).not.toContain(secret);
      }
    }
    for (const secret of secrets) {
      expect(document.body.innerHTML).not.toContain(secret);
      expect(inputs, `a field still holds ${secret}`).not.toContain(secret);
      expect(JSON.stringify(Object.entries(localStorage))).not.toContain(secret);
      expect(dump(outbox.load()), `the outbox holds ${secret}`).not.toContain(secret);
      for (const spy of logs) expect(JSON.stringify(spy.mock.calls)).not.toContain(secret);
    }
  });
});
