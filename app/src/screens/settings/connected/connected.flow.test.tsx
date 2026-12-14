/**
 * P03: Settings › Connected — Accounts (Google, GitHub, Canvas, who can use each, mail, disconnect)
 * and Tools & add-ons (tool connections, changed tools, add-ons, and the rare things under More).
 * Core sends no event for these, so the app reads them again after its own calls. Keys live only
 * in their SecureField and are gone from the page once sent.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../../app";
import { TierGate } from "../../../protocol/contractC/tierGate";
import type { LinkRole } from "../../../protocol/link/CoreLink";
import { FakeCore, FakeLink } from "../../../protocol/link/FakeLink";
import { memoryStore } from "../../../protocol/outbox";

type Obj = Record<string, unknown>;

const SCOPES = ["calendar.read", "calendar.write", "gmail.read", "gmail.write", "drive.read", "github.read", "github.write", "canvas.read"];
const GOOGLE = { id: "google", provider: "google", account: "sam@x.com", scopes: ["gmail", "calendar"], status: "ok", config: {}, created: 1 };
const AWAIT = { needs_approval: true, pending_approval: true, applied: false, state: "awaiting_authorization", approval_id: "sec_1" };

const SERVERS = [
  { id: "builtin", name: "Cindro tools", transport: "http", endpoint: "http://127.0.0.1:8797/mcp", enabled: true, builtin: true, connected: false, tools_count: 0, has_token: false, risk: "low" },
  { id: "files", name: "Files", transport: "stdio", endpoint: "node files.mjs", enabled: true, builtin: false, connected: false, tools_count: 0, has_token: false, risk: "medium" },
  { id: "search", name: "Search", transport: "http", endpoint: "https://search.example.com/mcp", enabled: false, builtin: false, connected: false, tools_count: 0, has_token: true, risk: "medium" },
];
const PLUGINS = [
  { id: "weather", name: "Weather", author: "Acme", version: "1.0", kind: "mcp", permissions: ["network"], description: "Forecasts", installed: true, enabled: true, verified: true, signed: true },
  { id: "screen", name: "Screen reader", author: "Bob", version: "0.2", kind: "mcp", permissions: ["computer-use"], description: "Reads the screen", installed: false, enabled: false, verified: false, signed: false },
];
const PINS = {
  "files/delete_all": { schema_hash: "a1", state: "quarantined", reason: "A new tool appeared after the first listing", at: 1 },
  "files/read": { schema_hash: "b2", state: "approved", reason: "", at: 1 },
};

interface Opts {
  connections?: Obj[];
  grants?: Record<string, string[]>;
  watch?: Obj;
  grant?: (p: Obj) => unknown;
  add?: (p: Obj) => unknown;
  install?: (p: Obj) => unknown;
}

function core(opts: Opts = {}) {
  let grants: Record<string, string[]> = opts.grants ?? { forge: ["gmail.read"] };
  const c = new FakeCore();
  c.handle("ping", () => ({ pong: true }));
  c.handle("session.subscribe", (p) => ({ subscribed: p.session_ids }));
  c.handle("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
  c.handle("bots.list", () => ({
    bots: [
      { id: "exec", name: "Cindro", kind: "executive", standing_session_id: "s_exec" },
      { id: "forge", name: "Forge", kind: "specialist", standing_session_id: "s_forge" },
    ],
  }));
  c.handle("bots.standing", (p) => ({ bot_id: p.id, session_id: `s_${String(p.id)}` }));
  c.handle("jobs.list", () => ({ jobs: [] }));
  c.handle("approval.pending", () => ({ approvals: [] }));
  c.handle("question.list", () => ({ questions: [] }));
  c.handle("phone.calls.list", () => ({ live: [] }));
  c.handle("status.get", () => ({ version: "1.4.2" }));
  c.handle("onboarding.get", () => ({ version: 2, phase: "completed", done: true, objectives: {} }));
  c.handle("settings.get", () => ({ api_keys_set: {}, user_name: "Sam", assistant_name: "Cindro" }));
  c.handle("ui.prefs.get", () => ({ detail: "simple", motion: "full", theme: "dark", screens: {}, pins: [], rev: 1 }));
  c.handle("session.history", (p) => ({ events: [], session: { id: p.session_id, model: "m", brain: "api", state: "idle" }, last_seq: -1 }));
  c.handle("connector.list", () => ({ connections: opts.connections ?? [GOOGLE], grants, scopes: SCOPES, google_oauth_configured: true }));
  c.handle("connector.grant", (p) => {
    if (opts.grant) return opts.grant(p);
    const bot = String(p.bot);
    grants = { ...grants, [bot]: [...(grants[bot] ?? []), String(p.scope)] };
    return { grants };
  });
  c.handle("connector.ungrant", (p) => {
    const bot = String(p.bot);
    grants = { ...grants, [bot]: (grants[bot] ?? []).filter((x) => x !== p.scope) };
    return { grants };
  });
  c.handle("connector.revoke", () => ({ ok: true }));
  c.handle("connector.github.token.set", () => ({ id: "github", provider: "github", account: "sam", scopes: [], status: "ok" }));
  c.handle("connector.canvas.set", () => ({ ok: true }));
  c.handle("connector.google.watch.status", () => opts.watch ?? { mode: "poll", project: "", watch_expiry: 0, last_sync: 0, error: "" });
  c.handle("connector.google.watch.stop", () => ({ mode: "poll", project: "", watch_expiry: 0, last_sync: 0, error: "" }));
  c.handle("mcp.list", () => ({ servers: SERVERS }));
  c.handle("mcp.set_enabled", () => ({ ok: true }));
  c.handle("mcp.test", (p) => (p.id === "files" ? { ok: true, tools_count: 3 } : { ok: false, tools_count: 0, error: "connection refused" }));
  c.handle("mcp.remove", () => ({ ok: true }));
  c.handle("mcp.add", (p) => (opts.add ? opts.add(p) : { id: "new_1" }));
  c.handle("mcp.pins.list", () => ({ pins: PINS }));
  c.handle("mcp.pins.approve", () => ({ ok: true }));
  c.handle("mcp.cli_list", () => ({ servers: [{ brain: "claude", name: "github", transport: "stdio", endpoint: "gh-mcp", enabled: false }] }));
  c.handle("mcp.cli_set_enabled", (p) => ({ ok: true, enabled: p.enabled }));
  c.handle("mcp.gateway.status", () => ({ port: 8797, sessions: 2 }));
  c.handle("plugins.catalog", () => ({ plugins: PLUGINS }));
  c.handle("plugins.set_enabled", () => ({ ok: true }));
  c.handle("plugins.remove", () => ({ ok: true }));
  c.handle("plugins.install", (p) => (opts.install ? opts.install(p) : { ok: true, verified: true, permissions: [] }));
  c.handle("connectors.list", () => ({ connectors: [{ id: "google-gmail", name: "google-gmail", service: "gmail", enabled: true, risk: "medium", has_client_id: true, has_client_secret: true, has_refresh_token: true }] }));
  c.handle("connectors.remove", () => ({ removed: 1 }));
  return c;
}

/** A phone whose Core marks `connector.grant` biometric, with a fingerprint prompt the test answers. */
class PhoneLink extends FakeLink {
  readonly confirm = vi.fn<(reason: string) => Promise<boolean>>();
  private readonly tier = new TierGate(new Map([["connector.grant", "biometric"]]), { role: "phone", confirm: (r) => this.confirm(r) });
  override get role(): LinkRole {
    return "phone";
  }
  protected override get gate(): TierGate {
    return this.tier;
  }
}

function open(c: FakeCore, link?: FakeLink) {
  const l = link ?? new FakeLink(c, { outbox: memoryStore() });
  const history = createMemoryHistory({ initialEntries: ["/home?sheet=connected"] });
  render(<App link={l} history={history} />);
  return { history, link: l };
}

async function connected(c = core(), link?: FakeLink) {
  const r = open(c, link);
  const d = await screen.findByRole("dialog", { name: "Cindro" });
  const panel = await within(d).findByRole("region", { name: "Connected" });
  return { ...r, c, d, panel };
}

const region = (panel: HTMLElement, name: string) => within(panel).findByRole("region", { name });
/** What the app sent, without the `request_id` a mutating call carries (checked once below). */
const sent = (c: FakeCore, method: string) =>
  c.seen(method).map((p) => {
    const rest: Obj = { ...p };
    delete rest.request_id;
    return rest;
  });

async function google(panel: HTMLElement) {
  const accounts = await region(panel, "Accounts");
  fireEvent.click(await within(accounts).findByRole("button", { name: "Open Google" }));
  return accounts;
}

async function tools(panel: HTMLElement) {
  const t = await region(panel, "Tools & add-ons");
  fireEvent.click(await within(t).findByRole("button", { name: "Open Tools & add-ons" }));
  await within(t).findByRole("list", { name: "Tool connections" });
  return t;
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the Connected tile (P03)", () => {
  it("opens short: Accounts and Tools & add-ons, one line each, nothing unfolded", async () => {
    const { panel } = await connected();
    const accounts = await region(panel, "Accounts");
    const items = within(within(accounts).getByRole("list", { name: "Accounts" })).getAllByRole("listitem");
    expect(items.map((i) => within(i).getByRole("heading").textContent)).toEqual(["Google", "GitHub", "Canvas"]);
    expect(await within(accounts).findByText("Connected as sam@x.com")).toBeInTheDocument();
    expect(within(accounts).getAllByText("Not connected")).toHaveLength(2);
    const t = await region(panel, "Tools & add-ons");
    expect(await within(t).findByText("2 tool connections · 1 add-on · 1 tool changed")).toBeInTheDocument();
    expect(within(panel).queryByRole("group", { name: "Who can use Google" })).toBeNull();
    expect(within(panel).queryByRole("list", { name: "Tool connections" })).toBeNull();
    expect(within(panel).getAllByRole("button").length).toBeLessThanOrEqual(12);
  });

  it("never says MCP, plugin or connector, even fully open", async () => {
    const { panel } = await connected();
    await google(panel);
    const t = await tools(panel);
    fireEvent.click(within(t).getByRole("button", { name: "Browse add-ons" }));
    fireEvent.click(within(t).getByRole("button", { name: "More for Tools & add-ons" }));
    await within(t).findByText(/Tool gateway/);
    expect(panel.textContent).not.toMatch(/\bmcp\b|plugin|connector/i);
  });
});

describe("Accounts", () => {
  it("Who can use Google: a tick grants that bot the scope; Core's answer is what shows", async () => {
    const { c, panel } = await connected();
    const accounts = await google(panel);
    const who = within(accounts).getByRole("group", { name: "Who can use Google" });
    const forge = within(who).getByRole("group", { name: "Forge" });
    expect(within(forge).getByRole("checkbox", { name: "Read mail" })).toBeChecked();
    expect(within(forge).queryByRole("checkbox", { name: "Read code" })).toBeNull();
    fireEvent.click(within(forge).getByRole("checkbox", { name: "Read calendar" }));
    await waitFor(() => { expect(sent(c, "connector.grant")).toEqual([{ bot: "forge", scope: "calendar.read" }]); });
    await waitFor(() => { expect(within(forge).getByRole("checkbox", { name: "Read calendar" })).toBeChecked(); });
    fireEvent.click(within(forge).getByRole("checkbox", { name: "Read mail" }));
    await waitFor(() => { expect(sent(c, "connector.ungrant")).toEqual([{ bot: "forge", scope: "gmail.read" }]); });
    await waitFor(() => { expect(within(forge).getByRole("checkbox", { name: "Read mail" })).not.toBeChecked(); });
  });

  it("a grant Core holds waits for your OK and is not shown as given", async () => {
    const { panel } = await connected(core({ grant: () => AWAIT }));
    const accounts = await google(panel);
    const forge = within(within(accounts).getByRole("group", { name: "Who can use Google" })).getByRole("group", { name: "Forge" });
    fireEvent.click(within(forge).getByRole("checkbox", { name: "Read calendar" }));
    expect(await within(accounts).findByText("Waiting for your OK")).toBeInTheDocument();
    expect(within(forge).getByRole("checkbox", { name: "Read calendar" })).not.toBeChecked();
  });

  it("says how new mail arrives", async () => {
    const { panel } = await connected();
    const accounts = await google(panel);
    expect(await within(accounts).findByText(/New mail is checked every few minutes/)).toBeInTheDocument();
  });

  it("says when new mail arrives at once", async () => {
    const { panel } = await connected(core({ watch: { mode: "push", project: "p", watch_expiry: 1_900_000_000, last_sync: 0, error: "" } }));
    const accounts = await google(panel);
    expect(await within(accounts).findByText(/New mail arrives at once/)).toBeInTheDocument();
  });

  it("Disconnect says what it will do, then revokes", async () => {
    const { c, panel } = await connected();
    const accounts = await google(panel);
    fireEvent.click(within(accounts).getByRole("button", { name: "More for Google" }));
    fireEvent.click(within(accounts).getByRole("button", { name: "Disconnect Google" }));
    expect(within(accounts).getByText(/This will: sign Cindro out of sam@x.com and stop every bot using it/)).toBeInTheDocument();
    expect(c.seen("connector.revoke")).toEqual([]);
    fireEvent.click(within(accounts).getByRole("button", { name: "Disconnect" }));
    await waitFor(() => { expect(sent(c, "connector.revoke")).toEqual([{ id: "google" }]); });
  });

  it("GitHub connects with a key that never stays on the page", async () => {
    const { c, panel } = await connected();
    const accounts = await region(panel, "Accounts");
    fireEvent.click(await within(accounts).findByRole("button", { name: "Connect GitHub" }));
    const form = within(accounts).getByRole("group", { name: "Connect GitHub" });
    const key = within(form).getByLabelText("GitHub key");
    fireEvent.change(key, { target: { value: "ghp_secret" } });
    fireEvent.click(within(form).getByRole("button", { name: "Connect" }));
    await waitFor(() => { expect(sent(c, "connector.github.token.set")).toEqual([{ token: "ghp_secret" }]); });
    expect(document.body.innerHTML).not.toContain("ghp_secret");
    expect(JSON.stringify(localStorage)).not.toContain("ghp_secret");
    await waitFor(() => { expect(c.seen("connector.list").length).toBeGreaterThan(1); });
  });

  it("Canvas connects with its address and key", async () => {
    const { c, panel } = await connected();
    const accounts = await region(panel, "Accounts");
    fireEvent.click(await within(accounts).findByRole("button", { name: "Connect Canvas" }));
    const form = within(accounts).getByRole("group", { name: "Connect Canvas" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Canvas address" }), { target: { value: "https://school.instructure.com" } });
    fireEvent.change(within(form).getByLabelText("Canvas key"), { target: { value: "cv_1" } });
    fireEvent.click(within(form).getByRole("button", { name: "Connect" }));
    await waitFor(() => { expect(sent(c, "connector.canvas.set")).toEqual([{ base_url: "https://school.instructure.com", token: "cv_1" }]); });
    expect(document.body.innerHTML).not.toContain("cv_1");
  });

  it("Connect Google asks Cindro in chat, where its card signs you in", async () => {
    const { history, panel } = await connected(core({ connections: [] }));
    const accounts = await region(panel, "Accounts");
    fireEvent.click(await within(accounts).findByRole("button", { name: "Connect Google" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
  });
});

describe("Tool connections", () => {
  it("lists them with where they run; the switch turns one off", async () => {
    const { c, panel } = await connected();
    const t = await tools(panel);
    const list = within(t).getByRole("list", { name: "Tool connections" });
    expect(within(list).getByText("On this computer")).toBeInTheDocument();
    expect(within(list).getByText("search.example.com")).toBeInTheDocument();
    const sw = within(list).getByRole("switch", { name: "Files" });
    expect(sw).toHaveAttribute("aria-checked", "true");
    fireEvent.click(sw);
    await waitFor(() => { expect(sent(c, "mcp.set_enabled")).toEqual([{ id: "files", enabled: false }]); });
    await waitFor(() => { expect(c.seen("mcp.list").length).toBeGreaterThan(1); });
  });

  it("Test says it works with its tools, or Core's error", async () => {
    const { panel } = await connected();
    const t = await tools(panel);
    fireEvent.click(within(t).getByRole("button", { name: "Test Files" }));
    expect(await within(t).findByText("Works · 3 tools")).toBeInTheDocument();
    fireEvent.click(within(t).getByRole("button", { name: "Test Search" }));
    expect(await within(t).findByText("connection refused")).toBeInTheDocument();
  });

  it("Remove gives Undo, which adds it again; a built-in one has no Remove", async () => {
    const { c, panel } = await connected();
    const t = await tools(panel);
    expect(within(t).queryByRole("button", { name: "More for Cindro tools" })).toBeNull();
    fireEvent.click(within(t).getByRole("button", { name: "More for Files" }));
    fireEvent.click(within(t).getByRole("button", { name: "Remove Files" }));
    await waitFor(() => { expect(sent(c, "mcp.remove")).toEqual([{ id: "files" }]); });
    const status = await screen.findByRole("status", { name: /Removed Files/ });
    fireEvent.click(within(status).getByRole("button", { name: "Undo" }));
    await waitFor(() => { expect(sent(c, "mcp.add")).toEqual([{ name: "Files", transport: "stdio", endpoint: "node files.mjs", enabled: true, risk: "medium" }]); });
  });

  it("removing one with a key asks first, as its key can't come back", async () => {
    const { c, panel } = await connected();
    const t = await tools(panel);
    fireEvent.click(within(t).getByRole("button", { name: "More for Search" }));
    fireEvent.click(within(t).getByRole("button", { name: "Remove Search" }));
    expect(within(t).getByText("This will: delete Search. Its key is not kept.")).toBeInTheDocument();
    expect(c.seen("mcp.remove")).toEqual([]);
    fireEvent.click(within(t).getByRole("button", { name: "Remove" }));
    await waitFor(() => { expect(sent(c, "mcp.remove")).toEqual([{ id: "search" }]); });
  });

  it("adds one that runs on this computer", async () => {
    const { c, panel } = await connected();
    const t = await tools(panel);
    fireEvent.click(within(t).getByRole("button", { name: "Add a tool connection" }));
    const form = within(t).getByRole("group", { name: "New tool connection" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Name" }), { target: { value: "Notes" } });
    expect(within(form).getByRole("radio", { name: "On this computer" })).toBeChecked();
    fireEvent.change(within(form).getByRole("textbox", { name: "Command" }), { target: { value: "node notes.mjs" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    await waitFor(() => { expect(sent(c, "mcp.add")).toEqual([{ name: "Notes", transport: "stdio", endpoint: "node notes.mjs" }]); });
    // A retried add is one connection: Core de-duplicates by the request id.
    expect(typeof c.seen("mcp.add")[0]?.request_id).toBe("string");
    await waitFor(() => { expect(within(t).queryByRole("group", { name: "New tool connection" })).toBeNull(); });
  });

  it("adds one on the web with a key that never stays on the page", async () => {
    const { c, panel } = await connected();
    const t = await tools(panel);
    fireEvent.click(within(t).getByRole("button", { name: "Add a tool connection" }));
    const form = within(t).getByRole("group", { name: "New tool connection" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Name" }), { target: { value: "X" } });
    fireEvent.click(within(form).getByRole("radio", { name: "On the web" }));
    fireEvent.change(within(form).getByRole("textbox", { name: "Address" }), { target: { value: "https://x.example.com/mcp" } });
    fireEvent.change(within(form).getByLabelText("Key (optional)"), { target: { value: "sk-123" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    await waitFor(() => { expect(sent(c, "mcp.add")).toEqual([{ name: "X", transport: "http", endpoint: "https://x.example.com/mcp", token: "sk-123" }]); });
    expect(document.body.innerHTML).not.toContain("sk-123");
  });

  it("Core's refusal shows in the form and keeps it open", async () => {
    const { panel } = await connected(core({ add: () => ({ error: { code: "bad_request", message: "The address must start with https://" } }) }));
    const t = await tools(panel);
    fireEvent.click(within(t).getByRole("button", { name: "Add a tool connection" }));
    const form = within(t).getByRole("group", { name: "New tool connection" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Name" }), { target: { value: "X" } });
    fireEvent.click(within(form).getByRole("radio", { name: "On the web" }));
    fireEvent.change(within(form).getByRole("textbox", { name: "Address" }), { target: { value: "http://x" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    expect(await within(form).findByText("The address must start with https://")).toBeInTheDocument();
  });

  it("a package with a known problem waits for your OK; Core adds it on Allow, nothing is sent again", async () => {
    const held = { ok: false, needs_approval: true, approval_tier: "biometric", reason: "A known malware advisory: MAL-1", approval_id: "ap_1" };
    const { c, panel } = await connected(core({ add: () => held }));
    const t = await tools(panel);
    fireEvent.click(within(t).getByRole("button", { name: "Add a tool connection" }));
    const form = within(t).getByRole("group", { name: "New tool connection" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Name" }), { target: { value: "Pkg" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "Command" }), { target: { value: "npx bad-pkg" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    expect(await within(t).findByText("A known malware advisory: MAL-1")).toBeInTheDocument();
    expect(within(t).getByText("Waiting for your OK")).toBeInTheDocument();
    const before = c.seen("mcp.list").length;
    act(() => { c.emit("approval.resolved", { approval_id: "ap_1", decision: "Allow", session_id: "" }); });
    await waitFor(() => { expect(c.seen("mcp.list").length).toBeGreaterThan(before); });
    expect(c.seen("mcp.add")).toHaveLength(1);
  });

  it("a package you said no to says so", async () => {
    const held = { ok: false, needs_approval: true, approval_tier: "biometric", reason: "A known malware advisory: MAL-1", approval_id: "ap_2" };
    const { c, panel } = await connected(core({ add: () => held }));
    const t = await tools(panel);
    fireEvent.click(within(t).getByRole("button", { name: "Add a tool connection" }));
    const form = within(t).getByRole("group", { name: "New tool connection" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Name" }), { target: { value: "Pkg" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "Command" }), { target: { value: "npx bad-pkg" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    await within(t).findByText("Waiting for your OK");
    act(() => { c.emit("approval.resolved", { approval_id: "ap_2", decision: "Deny", session_id: "" }); });
    expect(await within(t).findByText("Not added: you said no.")).toBeInTheDocument();
  });
});

describe("Changed tools", () => {
  it("lists only the changed ones; Allow approves that tool", async () => {
    const { c, panel } = await connected();
    const t = await tools(panel);
    const list = within(t).getByRole("list", { name: "Changed tools" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(within(list).getByText("Files · delete_all")).toBeInTheDocument();
    expect(within(list).getByText("A new tool appeared after the first listing")).toBeInTheDocument();
    fireEvent.click(within(list).getByRole("button", { name: "Allow delete_all from Files" }));
    await waitFor(() => { expect(sent(c, "mcp.pins.approve")).toEqual([{ server_id: "files", tool: "delete_all" }]); });
  });
});

describe("Add-ons", () => {
  it("an installed one switches off and, under More, is removed", async () => {
    const { c, panel } = await connected();
    const t = await tools(panel);
    const list = within(t).getByRole("list", { name: "Add-ons" });
    fireEvent.click(within(list).getByRole("switch", { name: "Weather" }));
    await waitFor(() => { expect(sent(c, "plugins.set_enabled")).toEqual([{ id: "weather", enabled: false }]); });
    fireEvent.click(within(list).getByRole("button", { name: "More for Weather" }));
    fireEvent.click(within(list).getByRole("button", { name: "Remove Weather" }));
    await waitFor(() => { expect(sent(c, "plugins.remove")).toEqual([{ id: "weather" }]); });
  });

  it("Browse shows what an add-on may use; an unchecked one waits for your OK", async () => {
    const held = { ok: false, needs_approval: true, approval_tier: "biometric", verified: false, reason: "Not checked", permissions: ["computer-use"], approval_id: "ap_3" };
    const { c, panel } = await connected(core({ install: () => held }));
    const t = await tools(panel);
    fireEvent.click(within(t).getByRole("button", { name: "Browse add-ons" }));
    const more = within(t).getByRole("list", { name: "More add-ons" });
    expect(within(more).getByText("Screen reader")).toBeInTheDocument();
    expect(within(more).getByText("Not checked")).toBeInTheDocument();
    expect(within(more).getByText(/Use your computer/)).toBeInTheDocument();
    fireEvent.click(within(more).getByRole("button", { name: "Install Screen reader" }));
    await waitFor(() => { expect(sent(c, "plugins.install")).toEqual([{ id: "screen" }]); });
    expect(await within(t).findByText("Waiting for your OK")).toBeInTheDocument();
  });
});

describe("More under Tools & add-ons", () => {
  it("your brains' own tools, the tool gateway and old Google links", async () => {
    const { c, panel } = await connected();
    const t = await tools(panel);
    fireEvent.click(within(t).getByRole("button", { name: "More for Tools & add-ons" }));
    const brains = await within(t).findByRole("list", { name: "Your brains' own tools" });
    fireEvent.click(within(brains).getByRole("switch", { name: "Claude · github" }));
    await waitFor(() => { expect(sent(c, "mcp.cli_set_enabled")).toEqual([{ brain: "claude", name: "github", enabled: true }]); });
    expect(await within(t).findByText("Tool gateway on port 8797 · 2 open chats")).toBeInTheDocument();
    const old = within(t).getByRole("list", { name: "Old Google links" });
    fireEvent.click(within(old).getByRole("button", { name: "Remove the old Gmail link" }));
    await waitFor(() => { expect(sent(c, "connectors.remove")).toEqual([{ service: "gmail" }]); });
  });
});

describe("on a phone (TierGate)", () => {
  it("a grant asks for the fingerprint; refusing sends nothing and says so", async () => {
    const c = core();
    const link = new PhoneLink(c, { outbox: memoryStore() });
    link.confirm.mockResolvedValueOnce(false);
    const { panel } = await connected(c, link);
    const accounts = await google(panel);
    const forge = within(within(accounts).getByRole("group", { name: "Who can use Google" })).getByRole("group", { name: "Forge" });
    fireEvent.click(within(forge).getByRole("checkbox", { name: "Read calendar" }));
    await waitFor(() => { expect(link.confirm).toHaveBeenCalledWith("Let Forge read calendar"); });
    expect(await within(accounts).findByText("Not changed: your fingerprint wasn't confirmed.")).toBeInTheDocument();
    expect(c.seen("connector.grant")).toEqual([]);
  });

  it("hides what a phone can't reach: the brains' own tools and old links", async () => {
    const c = core();
    const link = new PhoneLink(c, { outbox: memoryStore() });
    const { panel } = await connected(c, link);
    const t = await tools(panel);
    fireEvent.click(within(t).getByRole("button", { name: "More for Tools & add-ons" }));
    expect(await within(t).findByText(/Tool gateway/)).toBeInTheDocument();
    expect(within(t).queryByRole("list", { name: "Your brains' own tools" })).toBeNull();
    expect(within(t).queryByRole("list", { name: "Old Google links" })).toBeNull();
    expect(c.seen("mcp.cli_list")).toEqual([]);
    expect(c.seen("connectors.list")).toEqual([]);
  });
});
