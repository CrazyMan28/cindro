/**
 * P03: Settings › Connected — Accounts (Google, GitHub, Canvas, who can use each, mail, disconnect)
 * and Tools & add-ons (changed tools first, tool connections, add-ons, and the rare things under
 * More). The fixtures answer as a live jarvisd does (tests/contract/connected.contract.test.ts
 * checks them): account status `connected | revoked | error`, Core's real catalog, pins and
 * refusals, and a phone that Core doesn't route `mcp.pins.*`, `mcp.gateway.*`, `mcp.cli_*` or
 * `connectors.*` to. Keys live only in their SecureField and are gone once sent.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../../app";
import { TierGate } from "../../../protocol/contractC/tierGate";
import type { CallOpts, LinkRole } from "../../../protocol/link/CoreLink";
import { FakeCore, FakeLink } from "../../../protocol/link/FakeLink";
import { memoryStore } from "../../../protocol/outbox";
import { PHONE_UNROUTED } from "../../../services/connected";
import type { Services } from "../../../services/services";

type Obj = Record<string, unknown>;

// The services the app made, to look inside its stores (a key must never reach them).
const made = vi.hoisted(() => [] as Services[]);
vi.mock("../../../services/services", async (load) => {
  const m = await load<typeof import("../../../services/services")>();
  return {
    ...m,
    createServices: (...a: Parameters<typeof m.createServices>) => {
      const s = m.createServices(...a);
      made.push(s);
      return s;
    },
  };
});

/** Core's knownScopes, in its order (ConnectorBroker::knownScopes). */
const SCOPES = ["calendar.read", "calendar.write", "gmail.read", "gmail.write", "drive.read", "github.read", "github.write", "canvas.read"];
/** A Google sign-in for mail and calendar only (Core keeps the consented services as `scopes`). */
const GOOGLE = { id: "google", provider: "google", account: "sam@x.com", scopes: ["calendar", "gmail"], status: "connected", config: {}, created: 1 };
const GITHUB = { id: "github", provider: "github", account: "", scopes: [], status: "connected", config: {}, created: 2 };
/** The host-security hold, as ControlServerSecurityApproval answers it. */
const AWAIT = (id: string) => ({ needs_approval: true, pending_approval: true, applied: false, state: "awaiting_authorization", approval_id: id, card: {} });

const SERVERS = [
  { id: "computer-use", name: "Computer Use", transport: "http", endpoint: "http://127.0.0.1:8794/mcp", enabled: true, builtin: true, connected: false, tools_count: 0, has_token: false, risk: "high" },
  { id: "files", name: "Files", transport: "stdio", endpoint: "node files.mjs", enabled: true, builtin: false, connected: false, tools_count: 0, has_token: false, risk: "medium" },
  { id: "search", name: "Search", transport: "http", endpoint: "https://search.example.com/mcp", enabled: false, builtin: false, connected: false, tools_count: 0, has_token: true, risk: "medium" },
  // Rows other places own: an old Google link, a brain's own tool imported, an add-on's own row.
  { id: "a1b2", name: "google-gmail", transport: "http", endpoint: "https://gmail.example/mcp", enabled: true, builtin: false, connected: false, tools_count: 0, has_token: false, risk: "medium" },
  { id: "c3d4", name: "cli:claude:github", transport: "stdio", endpoint: "gh-mcp", enabled: true, builtin: false, connected: false, tools_count: 0, has_token: false, risk: "medium" },
  { id: "plugin:web-research", name: "Web Research", transport: "http", endpoint: "http://127.0.0.1:9100/mcp", enabled: true, builtin: false, connected: false, tools_count: 0, has_token: false, risk: "medium" },
];
/** `plugins.catalog` from a live jarvisd (plugins/catalog), with Web Research installed. */
const PLUGINS = [
  { author: "Cindro Core", description: "Drive the real desktop: screenshots, mouse, keyboard, window control and a browser bridge over the computer-use MCP server.", enabled: true, id: "computer-use", installed: true, kind: "mcp", name: "Computer Use", permissions: ["screen.capture", "input.control", "browser.automate", "network"], signed: false, verified: false, version: "1.2.0" },
  { author: "community", description: "Adds high-level git workflows the brain can call: safe rebase, branch promote (develop to qa to main), and a guarded force-push assistant.", enabled: false, id: "git-skills", installed: false, kind: "skill", name: "Git Power Skills", permissions: ["fs.read", "fs.write", "shell.git"], signed: false, verified: false, version: "0.4.1" },
  { author: "Cindro Labs", description: "A tiny signed sample: a stdio MCP server that echoes, plus a skill.", enabled: false, endpoint: "hello-mcp --stdio", env_keys: ["HELLO_TOKEN"], id: "hello-mcp", installed: false, kind: "both", name: "Hello MCP", permissions: ["filesystem:/tmp/hello-mcp", "network:api.hello.test"], signed: true, skill_path: "skill/SKILL.md", transport: "stdio", verified: false, version: "1.0.0" },
  { author: "Cindro Labs", description: "Fan-out web search + page fetch as an MCP tool, plus a deep-research skill that adversarially verifies claims and writes a cited report.", enabled: true, id: "web-research", installed: true, kind: "both", name: "Web Research", permissions: ["network", "fs.write"], signed: false, verified: false, version: "2.0.0" },
];
/** Core's pins: "new tool" and "schema changed" are its only reasons; pins outlive a removed server. */
const PINS = {
  "files/delete_all": { schema_hash: "a1", state: "quarantined", reason: "new tool", at: 1 },
  "files/read": { schema_hash: "b2", state: "approved", reason: "", at: 1 },
  "search/query": { schema_hash: "c3", state: "quarantined", reason: "schema changed", new_hash: "c4", at: 1 },
  "gone/wipe": { schema_hash: "d5", state: "quarantined", reason: "new tool", at: 1 },
};
const BOTS = [
  { id: "exec", name: "Cindro", kind: "executive", standing_session_id: "s_exec" },
  { id: "forge", name: "Forge", kind: "specialist", standing_session_id: "s_forge" },
  { id: "atlas", name: "Atlas", kind: "specialist", standing_session_id: "s_atlas" },
];

interface Opts {
  connections?: Obj[];
  grants?: Record<string, string[]>;
  watch?: Obj;
  detail?: "simple" | "detailed";
  bots?: () => unknown;
  servers?: Obj[];
  grant?: (p: Obj) => unknown;
  add?: (p: Obj) => unknown;
  install?: (p: Obj) => unknown;
  github?: (p: Obj) => unknown;
  setEnabled?: (p: Obj) => unknown;
  watchSetup?: (p: Obj) => unknown;
}

function core(opts: Opts = {}) {
  let grants: Record<string, string[]> = opts.grants ?? { forge: ["gmail.read"] };
  let connections: Obj[] = opts.connections ?? [GOOGLE];
  const c = new FakeCore();
  c.handle("ping", () => ({ pong: true }));
  c.handle("session.subscribe", (p) => ({ subscribed: p.session_ids }));
  c.handle("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
  c.handle("bots.list", () => (opts.bots ? opts.bots() : { bots: BOTS }));
  c.handle("bots.standing", (p) => ({ bot_id: p.id, session_id: `s_${String(p.id)}` }));
  c.handle("jobs.list", () => ({ jobs: [] }));
  c.handle("approval.pending", () => ({ approvals: [] }));
  c.handle("question.list", () => ({ questions: [] }));
  c.handle("phone.calls.list", () => ({ live: [] }));
  c.handle("status.get", () => ({ version: "1.4.2" }));
  c.handle("onboarding.get", () => ({ version: 2, phase: "completed", done: true, objectives: {} }));
  c.handle("settings.get", () => ({ api_keys_set: {}, user_name: "Sam", assistant_name: "Cindro" }));
  c.handle("ui.prefs.get", () => ({ detail: opts.detail ?? "simple", motion: "full", theme: "dark", screens: {}, pins: [], rev: 1 }));
  c.handle("session.history", (p) => ({ events: [], session: { id: p.session_id, model: "m", brain: "api", state: "idle" }, last_seq: -1 }));
  c.handle("connector.list", () => ({ connections, grants, scopes: SCOPES, google_oauth_configured: true }));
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
  // Core keeps a revoked row and only marks it (ConnectorBroker::revoke).
  c.handle("connector.revoke", (p) => {
    connections = connections.map((x) => (x.id === p.id ? { ...x, status: "revoked" } : x));
    grants = Object.fromEntries(Object.entries(grants).map(([b, s]) => [b, s.filter((x) => !x.startsWith(p.id === "google" ? "g" : String(p.id)))]));
    return { ok: true };
  });
  c.handle("connector.github.token.set", (p) => {
    if (opts.github) return opts.github(p);
    connections = [...connections.filter((x) => x.id !== "github"), GITHUB];
    return GITHUB;
  });
  c.handle("connector.canvas.set", () => ({ ok: true }));
  // Core leaves the watch's unset fields out.
  c.handle("connector.google.watch.status", () => opts.watch ?? { mode: "poll", project: "", error: "" });
  c.handle("connector.google.watch.setup", (p) => (opts.watchSetup ? opts.watchSetup(p) : { mode: "push", project: p.project, watch_expiry: 1_900_000_000_000, error: "" }));
  c.handle("connector.google.watch.stop", () => ({ mode: "poll", project: "", error: "" }));
  c.handle("mcp.list", () => ({ servers: opts.servers ?? SERVERS }));
  c.handle("mcp.set_enabled", (p) => (opts.setEnabled ? opts.setEnabled(p) : { ok: true }));
  c.handle("mcp.test", (p) => (p.id === "files" ? { ok: true, tools_count: 3 } : { ok: false, tools_count: 0, error: "no JSON-RPC result for tools/list (MCP server exited)" }));
  c.handle("mcp.remove", () => ({ ok: true }));
  c.handle("mcp.add", (p) => (opts.add ? opts.add(p) : { ok: true, id: "new_1" }));
  c.handle("mcp.pins.list", () => ({ pins: PINS }));
  c.handle("mcp.pins.approve", () => ({ ok: true }));
  c.handle("mcp.cli_list", () => ({ servers: [{ brain: "claude", name: "github", transport: "stdio", endpoint: "gh-mcp", enabled: false }] }));
  c.handle("mcp.cli_set_enabled", (p) => ({ ok: true, enabled: p.enabled }));
  c.handle("mcp.gateway.status", () => ({ port: 8797, sessions: 2 }));
  c.handle("plugins.catalog", () => ({ plugins: PLUGINS }));
  c.handle("plugins.set_enabled", () => ({ ok: true }));
  c.handle("plugins.remove", () => ({ ok: true }));
  c.handle("plugins.install", (p) => (opts.install ? opts.install(p) : { ok: true, verified: true, permissions: [] }));
  c.handle("connectors.list", () => ({ connectors: [{ id: "a1b2", name: "google-gmail", service: "gmail", enabled: true, risk: "medium", has_client_id: true, has_client_secret: true, has_refresh_token: true }] }));
  c.handle("connectors.remove", () => ({ removed: 1 }));
  return c;
}

/** A phone: Core marks `connector.grant` biometric, and doesn't route the methods DeviceServer has no branch for. */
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

function phoneCore(c: FakeCore): FakeCore {
  for (const m of PHONE_UNROUTED) c.handle(m, () => ({ error: { code: "unknown_method", message: `unknown method: ${m}` } }));
  return c;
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
/** The opts each call of `method` went out with (a key's call must be `secure`). */
function optsOf(spy: { mock: { calls: unknown[][] } }, method: string): (CallOpts | undefined)[] {
  return spy.mock.calls.filter((a) => a[0] === method).map((a) => a[2] as CallOpts | undefined);
}
/** Everything the app keeps: its store, its Query cache and localStorage. */
function kept(): string {
  const s = made.at(-1);
  const cache = s ? s.query.getQueryCache().getAll().map((q) => q.state.data) : [];
  return JSON.stringify([s?.app.getState(), cache, localStorage]);
}

async function google(panel: HTMLElement) {
  const accounts = await region(panel, "Accounts");
  fireEvent.click(await within(accounts).findByRole("button", { name: "Open Google" }));
  await within(accounts).findByRole("list", { name: "Who can use Google" });
  return accounts;
}

/** Opens one bot's switches in Who can use Google. */
async function changeFor(accounts: HTMLElement, bot: string) {
  fireEvent.click(within(accounts).getByRole("button", { name: `Change what ${bot} can use` }));
  return within(accounts).findByRole("group", { name: `What ${bot} can use in Google` });
}

async function tools(panel: HTMLElement) {
  const t = await region(panel, "Tools & add-ons");
  fireEvent.click(await within(t).findByRole("button", { name: "Open Tools & add-ons" }));
  await within(t).findByRole("list", { name: "Tool connections" });
  return t;
}

const moreFor = (scope: HTMLElement, name: string) => {
  fireEvent.click(within(scope).getByRole("button", { name: `More for ${name}` }));
};

beforeEach(() => {
  localStorage.clear();
  made.length = 0;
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
    // Only the rows Tools owns count: not the old link, the brain's tool or the add-on's row.
    expect(await within(t).findByText("3 tool connections · 2 add-ons")).toBeInTheDocument();
    expect(within(t).getByText("2 tools need your OK")).toBeInTheDocument();
    expect(within(panel).queryByRole("list", { name: "Who can use Google" })).toBeNull();
    expect(within(panel).queryByRole("list", { name: "Tool connections" })).toBeNull();
    expect(within(panel).getAllByRole("button").length).toBeLessThanOrEqual(12);
  });

  it("never says MCP, plugin or connector, even fully open with Core's own catalog and errors", async () => {
    const { panel } = await connected();
    const accounts = await google(panel);
    await changeFor(accounts, "Forge");
    const t = await tools(panel);
    moreFor(within(t).getByRole("list", { name: "Tool connections" }), "Search");
    fireEvent.click(within(t).getByRole("button", { name: "Test Search" }));
    await within(t).findByText("Didn't answer.");
    fireEvent.click(within(t).getByRole("button", { name: "Browse add-ons" }));
    await within(t).findByRole("list", { name: "More add-ons" });
    fireEvent.click(within(t).getByRole("button", { name: "More tools settings" }));
    await within(t).findByText(/Your brains can use these tools/);
    // A folder an add-on may use is shown as it is (Core's data, e.g. /tmp/hello-mcp), never renamed.
    const said = panel.textContent.replace(/\/[\w./-]+/g, "");
    expect(said.match(/.{0,40}(\bmcp\b|plugin|connector|provider|unknown method).{0,40}/i)?.[0]).toBeUndefined();
  });

  it("things that need you come first, and the Connected tile says so", async () => {
    const broken = { ...GOOGLE, id: "canvas", provider: "canvas", account: "", scopes: ["canvas"], status: "error" };
    const { d, panel } = await connected(core({ connections: [GOOGLE, broken] }));
    const accounts = await region(panel, "Accounts");
    const items = within(within(accounts).getByRole("list", { name: "Accounts" })).getAllByRole("listitem");
    await waitFor(() => { expect(items[0] && within(items[0]).getByRole("heading").textContent).toBe("Canvas"); });
    // Two changed tools and one account that needs signing in again.
    const tile = within(d).getByRole("button", { name: /^Connected/ });
    await waitFor(() => { expect(tile).toHaveTextContent("3 need you"); });
    expect(tile).not.toHaveTextContent("All connected");
    // S12's tiles mark the summary itself.
    expect(within(tile).getByText("3 need you")).toHaveAttribute("data-tone", "needs");
    const t = await tools(panel);
    const groups = within(t).getAllByRole("list").map((l) => l.getAttribute("aria-label"));
    expect(groups[0]).toBe("Changed tools");
  });
});

describe("Accounts", () => {
  it("reads Core's real states: connected, revoked (Connect again) and error (Reconnect)", async () => {
    const revoked = { ...GITHUB, status: "revoked" };
    const broken = { id: "canvas", provider: "canvas", account: "", scopes: ["canvas"], status: "error", config: {}, created: 3 };
    const { panel } = await connected(core({ connections: [GOOGLE, revoked, broken] }));
    const accounts = await region(panel, "Accounts");
    const row = async (name: string) => {
      const li = (await within(accounts).findByRole("heading", { name })).closest("li");
      if (!li) throw new Error(name);
      return within(li);
    };
    const g = await row("Google");
    expect(g.getByText("Connected as sam@x.com")).toBeInTheDocument();
    expect(g.queryByText(/Needs/)).toBeNull();
    const gh = await row("GitHub");
    expect(gh.getByText("Not connected")).toBeInTheDocument();
    expect(gh.getByRole("button", { name: "Connect GitHub" })).toBeInTheDocument();
    expect(gh.queryByRole("button", { name: "Open GitHub" })).toBeNull();
    const cv = await row("Canvas");
    expect(cv.getByText("Needs signing in again")).toBeInTheDocument();
    fireEvent.click(cv.getByRole("button", { name: "Reconnect Canvas" }));
    expect(await within(accounts).findByRole("group", { name: "Connect Canvas" })).toBeInTheDocument();
  });

  it("Disconnect says what it will do, revokes, and the account can be connected again", async () => {
    const { c, panel } = await connected(core({ connections: [GOOGLE, GITHUB] }));
    const accounts = await region(panel, "Accounts");
    fireEvent.click(await within(accounts).findByRole("button", { name: "Open GitHub" }));
    moreFor(accounts, "GitHub");
    const ask = within(accounts).getByRole("button", { name: "Disconnect GitHub" });
    fireEvent.click(ask);
    expect(within(accounts).getByText(/This will: sign Cindro out of GitHub and stop every bot using it/)).toBeInTheDocument();
    expect(c.seen("connector.revoke")).toEqual([]);
    fireEvent.click(within(accounts).getByRole("button", { name: "Cancel" }));
    expect(within(accounts).getByRole("button", { name: "Disconnect GitHub" })).toHaveFocus();
    fireEvent.click(within(accounts).getByRole("button", { name: "Disconnect GitHub" }));
    fireEvent.click(within(accounts).getByRole("button", { name: "Disconnect" }));
    await waitFor(() => { expect(sent(c, "connector.revoke")).toEqual([{ id: "github" }]); });
    const connect = await within(accounts).findByRole("button", { name: "Connect GitHub" });
    const li = connect.closest("li");
    expect(li && within(li).getByText("Not connected")).toBeInTheDocument();
    expect(within(accounts).queryByRole("button", { name: "Disconnect" })).toBeNull();
    expect(connect).toHaveFocus();
  });

  it("Who can use Google: one line per bot; Change opens that bot's switches only; Core's answer shows", async () => {
    const { c, panel } = await connected();
    const accounts = await google(panel);
    const who = within(accounts).getByRole("list", { name: "Who can use Google" });
    const lines = within(who).getAllByRole("listitem").map((l) => l.textContent);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/Cindro.*Nothing yet/);
    expect(lines.find((l) => l.startsWith("Forge"))).toMatch(/Forge.*Read mail/);
    expect(within(accounts).queryByRole("switch")).toBeNull();
    const forge = await changeFor(accounts, "Forge");
    expect(within(accounts).getAllByRole("group", { name: /^What .* can use in Google$/ })).toHaveLength(1);
    expect(within(forge).getByRole("switch", { name: "Read mail" })).toHaveAttribute("aria-checked", "true");
    expect(within(forge).queryByRole("switch", { name: "Read code" })).toBeNull();
    fireEvent.click(within(forge).getByRole("switch", { name: "Read calendar" }));
    await waitFor(() => { expect(sent(c, "connector.grant")).toEqual([{ bot: "forge", scope: "calendar.read" }]); });
    await waitFor(() => { expect(within(forge).getByRole("switch", { name: "Read calendar" })).toHaveAttribute("aria-checked", "true"); });
    fireEvent.click(within(forge).getByRole("switch", { name: "Read mail" }));
    await waitFor(() => { expect(sent(c, "connector.ungrant")).toEqual([{ bot: "forge", scope: "gmail.read" }]); });
    await waitFor(() => { expect(within(forge).getByRole("switch", { name: "Read mail" })).toHaveAttribute("aria-checked", "false"); });
    expect(within(forge).getByText("Sending mail always asks you first.")).toBeInTheDocument();
    fireEvent.click(within(accounts).getByRole("button", { name: "Done with Forge" }));
    expect(within(accounts).queryByRole("group", { name: "What Forge can use in Google" })).toBeNull();
    expect(within(accounts).getByRole("button", { name: "Change what Forge can use" })).toHaveFocus();
  });

  it("an opened account with three bots has at most ten things to touch", async () => {
    const { panel } = await connected();
    const accounts = await google(panel);
    const li = within(accounts).getByRole("heading", { name: "Google" }).closest("li");
    if (!li) throw new Error("no Google row");
    const touch = within(li).queryAllByRole("button").length + within(li).queryAllByRole("switch").length + within(li).queryAllByRole("textbox").length;
    expect(touch).toBeLessThanOrEqual(10);
  });

  it("offers only what the sign-in allows; the rest says to reconnect", async () => {
    const { panel } = await connected();
    const accounts = await google(panel);
    const forge = await changeFor(accounts, "Forge");
    // Signed in for mail and calendar, without drafts or Drive.
    expect(within(forge).queryByRole("switch", { name: "Read files" })).toBeNull();
    expect(within(forge).queryByRole("switch", { name: "Draft and send mail" })).toBeNull();
    expect(within(forge).getByText("Reconnect Google to allow: Draft and send mail, Read files.")).toBeInTheDocument();
  });

  it("a change Core holds waits for your phone, and lands when Core applies it", async () => {
    let grants: Record<string, string[]> = { forge: ["gmail.read"] };
    const c = core({ grant: () => AWAIT("sec_1") });
    c.handle("connector.list", () => ({ connections: [GOOGLE], grants, scopes: SCOPES }));
    const { panel } = await connected(c);
    const accounts = await google(panel);
    const forge = await changeFor(accounts, "Forge");
    const sw = within(forge).getByRole("switch", { name: "Read calendar" });
    fireEvent.click(sw);
    await waitFor(() => { expect(sw).toHaveAccessibleDescription("Waiting for your phone"); });
    expect(sw).toHaveAttribute("data-state", "pending");
    grants = { forge: ["gmail.read", "calendar.read"] };
    act(() => { c.emit("security.configuration_applied", { approval_id: "sec_1", method: "connector.grant", ok: true, error: "" }); });
    await waitFor(() => { expect(within(forge).getByRole("switch", { name: "Read calendar" })).toHaveAttribute("data-state", "on"); });
    expect(within(accounts).queryByText("Waiting for your phone")).toBeNull();
  });

  it("a held change you deny says so, and the wait clears", async () => {
    const c = core({ grant: () => AWAIT("sec_2") });
    const { panel } = await connected(c);
    const accounts = await google(panel);
    const forge = await changeFor(accounts, "Forge");
    fireEvent.click(within(forge).getByRole("switch", { name: "Read calendar" }));
    await within(forge).findByText("Waiting for your phone");
    act(() => { c.emit("approval.resolved", { approval_id: "sec_2", decision: "deny", session_id: "", by_device: "admin" }); });
    expect(await within(forge).findByText("Not changed: you said no.")).toBeInTheDocument();
    expect(within(forge).queryByText("Waiting for your phone")).toBeNull();
    expect(within(forge).getByRole("switch", { name: "Read calendar" })).toHaveAttribute("data-state", "off");
  });

  it("a held change Core couldn't apply says why", async () => {
    const c = core({ grant: () => AWAIT("sec_3") });
    const { panel } = await connected(c);
    const accounts = await google(panel);
    const forge = await changeFor(accounts, "Forge");
    fireEvent.click(within(forge).getByRole("switch", { name: "Read calendar" }));
    await within(forge).findByText("Waiting for your phone");
    act(() => { c.emit("security.configuration_applied", { approval_id: "sec_3", method: "connector.grant", ok: false, error: "The security configuration or requesting device changed. Submit the change again." }); });
    expect(await within(forge).findByText(/Submit the change again/)).toBeInTheDocument();
    expect(within(forge).queryByText("Waiting for your phone")).toBeNull();
  });

  it("a switch keeps the keyboard while its change is on its way", async () => {
    const c = core();
    c.handle("connector.grant", () => c.defer());
    const { panel } = await connected(c);
    const accounts = await google(panel);
    const forge = await changeFor(accounts, "Forge");
    const sw = within(forge).getByRole("switch", { name: "Read calendar" });
    sw.focus();
    fireEvent.click(sw);
    await waitFor(() => { expect(sw).toHaveAttribute("aria-disabled", "true"); });
    expect(sw).not.toBeDisabled();
    expect(sw).toHaveFocus();
    act(() => { c.settle("connector.grant", { grants: { forge: ["gmail.read", "calendar.read"] } }); });
    await waitFor(() => { expect(sw).not.toHaveAttribute("aria-disabled"); });
  });

  it("a Core that needs a recovery PIN first says so, with a fix", async () => {
    const c = core({ grant: () => ({ error: { code: "independent_authorization_required", message: "Set a recovery PIN or enroll your phone before enabling computer use." } }) });
    const { panel } = await connected(c);
    const accounts = await google(panel);
    const forge = await changeFor(accounts, "Forge");
    fireEvent.click(within(forge).getByRole("switch", { name: "Read calendar" }));
    expect(await within(forge).findByText("Set a recovery PIN first, so your OK can be checked.")).toBeInTheDocument();
    expect(within(forge).getByRole("button", { name: "Set it up with Cindro" })).toBeInTheDocument();
  });

  it("says how new mail arrives", async () => {
    const { panel } = await connected();
    const accounts = await google(panel);
    expect(await within(accounts).findByText(/New mail is checked every few minutes/)).toBeInTheDocument();
  });

  it("says when new mail arrives at once", async () => {
    const { panel } = await connected(core({ watch: { mode: "push", project: "p", watch_expiry: 1_900_000_000_000, last_sync: 0, error: "" } }));
    const accounts = await google(panel);
    expect(await within(accounts).findByText(/New mail arrives at once/)).toBeInTheDocument();
  });

  it("instant mail: Ask Cindro first, or a project turns it on; Core's refusal shows; Stop turns it off", async () => {
    let refuse = true;
    const c = core({ watchSetup: (p) => (refuse ? { error: { code: "not_connected", message: "Connect Gmail first." } } : { mode: "push", project: p.project, watch_expiry: 1_900_000_000_000, error: "" }) });
    const { panel } = await connected(c);
    const accounts = await google(panel);
    moreFor(accounts, "Google");
    expect(within(accounts).getByRole("button", { name: "Ask Cindro to set up instant mail" })).toBeInTheDocument();
    const project = within(accounts).getByRole("textbox", { name: "Google Cloud project" });
    expect(project).toHaveAccessibleDescription(/The project Cindro listens on/);
    fireEvent.change(project, { target: { value: "my-proj" } });
    fireEvent.click(within(accounts).getByRole("button", { name: "Turn on instant mail" }));
    expect(await within(accounts).findByText("Connect Gmail first.")).toBeInTheDocument();
    refuse = false;
    c.handle("connector.google.watch.status", () => ({ mode: "push", project: "my-proj", watch_expiry: 1_900_000_000_000, error: "" }));
    fireEvent.click(within(accounts).getByRole("button", { name: "Turn on instant mail" }));
    await waitFor(() => { expect(sent(c, "connector.google.watch.setup")).toEqual([{ project: "my-proj" }, { project: "my-proj" }]); });
    fireEvent.click(await within(accounts).findByRole("button", { name: "Stop instant mail" }));
    await waitFor(() => { expect(sent(c, "connector.google.watch.stop")).toEqual([{}]); });
  });

  it("GitHub connects with a key that is sent secure and kept nowhere", async () => {
    const { c, link, panel } = await connected();
    const spy = vi.spyOn(link, "callRaw");
    const accounts = await region(panel, "Accounts");
    fireEvent.click(await within(accounts).findByRole("button", { name: "Connect GitHub" }));
    const form = within(accounts).getByRole("group", { name: "Connect GitHub" });
    const key = within(form).getByLabelText("GitHub key");
    await waitFor(() => { expect(key).toHaveFocus(); });
    fireEvent.change(key, { target: { value: "ghp_secret" } });
    fireEvent.click(within(form).getByRole("button", { name: "Connect" }));
    await waitFor(() => { expect(sent(c, "connector.github.token.set")).toEqual([{ token: "ghp_secret" }]); });
    expect(optsOf(spy, "connector.github.token.set")).toEqual([expect.objectContaining({ secure: true })]);
    await waitFor(() => { expect(within(accounts).queryByRole("group", { name: "Connect GitHub" })).toBeNull(); });
    expect(await within(accounts).findByRole("button", { name: "Open GitHub" })).toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain("ghp_secret");
    expect(kept()).not.toContain("ghp_secret");
  });

  it("GitHub's form takes the Connect button's place, and Cancel or Esc give the focus back", async () => {
    const { panel } = await connected();
    const accounts = await region(panel, "Accounts");
    fireEvent.click(await within(accounts).findByRole("button", { name: "Connect GitHub" }));
    const form = within(accounts).getByRole("group", { name: "Connect GitHub" });
    const row = form.closest("li");
    if (!row) throw new Error("no GitHub row");
    expect(within(row).getAllByRole("button").filter((b) => b.textContent === "Connect")).toHaveLength(1);
    expect(within(accounts).getByRole("button", { name: "Close GitHub" })).toBeInTheDocument();
    fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    const opener = within(accounts).getByRole("button", { name: "Connect GitHub" });
    expect(opener).toHaveFocus();
    fireEvent.click(opener);
    fireEvent.keyDown(within(accounts).getByLabelText("GitHub key"), { key: "Escape" });
    // The form folds shut (an exit motion), then is gone.
    await waitFor(() => { expect(within(accounts).queryByRole("group", { name: "Connect GitHub" })).toBeNull(); });
    expect(within(accounts).getByRole("button", { name: "Connect GitHub" })).toHaveFocus();
    expect(screen.getByRole("dialog", { name: "Cindro" })).toBeInTheDocument();
  });

  it("a refused GitHub key says why, that the key was cleared, and offers to paste a new one", async () => {
    const { panel } = await connected(core({ github: () => ({ error: { code: "bad_request", message: "token is required" } }) }));
    const accounts = await region(panel, "Accounts");
    fireEvent.click(await within(accounts).findByRole("button", { name: "Connect GitHub" }));
    const form = within(accounts).getByRole("group", { name: "Connect GitHub" });
    fireEvent.change(within(form).getByLabelText("GitHub key"), { target: { value: "ghp_x" } });
    fireEvent.click(within(form).getByRole("button", { name: "Connect" }));
    const alert = await within(form).findByRole("alert");
    await waitFor(() => { expect(alert).toHaveTextContent("token is required"); });
    expect(alert).toHaveTextContent("The key was cleared. Paste it again to retry.");
    fireEvent.click(within(form).getByRole("button", { name: "Paste a new key" }));
    expect(within(form).getByLabelText("GitHub key")).toHaveFocus();
  });

  it("a held GitHub key waits for your phone; a Deny says so and keeps the form", async () => {
    const { c, panel } = await connected(core({ github: () => AWAIT("sec_gh") }));
    const accounts = await region(panel, "Accounts");
    fireEvent.click(await within(accounts).findByRole("button", { name: "Connect GitHub" }));
    const form = within(accounts).getByRole("group", { name: "Connect GitHub" });
    fireEvent.change(within(form).getByLabelText("GitHub key"), { target: { value: "ghp_y" } });
    fireEvent.click(within(form).getByRole("button", { name: "Connect" }));
    expect(await within(form).findByText("Waiting for your phone")).toBeInTheDocument();
    act(() => { c.emit("approval.resolved", { approval_id: "sec_gh", decision: "deny", session_id: "", by_device: "admin" }); });
    expect(await within(form).findByText("Not changed: you said no.")).toBeInTheDocument();
    expect(within(form).queryByText("Waiting for your phone")).toBeNull();
    expect(within(accounts).getByRole("group", { name: "Connect GitHub" })).toBeInTheDocument();
  });

  it("Canvas connects with its address and key, sent secure", async () => {
    const { c, link, panel } = await connected();
    const spy = vi.spyOn(link, "callRaw");
    const accounts = await region(panel, "Accounts");
    fireEvent.click(await within(accounts).findByRole("button", { name: "Connect Canvas" }));
    const form = within(accounts).getByRole("group", { name: "Connect Canvas" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Canvas address" }), { target: { value: "https://school.instructure.com" } });
    fireEvent.change(within(form).getByLabelText("Canvas key"), { target: { value: "cv_1" } });
    fireEvent.click(within(form).getByRole("button", { name: "Connect" }));
    await waitFor(() => { expect(sent(c, "connector.canvas.set")).toEqual([{ base_url: "https://school.instructure.com", token: "cv_1" }]); });
    expect(optsOf(spy, "connector.canvas.set")).toEqual([expect.objectContaining({ secure: true })]);
    expect(document.body.innerHTML).not.toContain("cv_1");
    expect(kept()).not.toContain("cv_1");
  });

  it("Canvas: an address that isn't https is caught before the key is taken", async () => {
    const { c, panel } = await connected();
    const accounts = await region(panel, "Accounts");
    fireEvent.click(await within(accounts).findByRole("button", { name: "Connect Canvas" }));
    const form = within(accounts).getByRole("group", { name: "Connect Canvas" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Canvas address" }), { target: { value: "http://school.example" } });
    const key = within(form).getByLabelText("Canvas key");
    fireEvent.change(key, { target: { value: "cv_2" } });
    fireEvent.click(within(form).getByRole("button", { name: "Connect" }));
    expect(await within(form).findByText("The address must start with https://")).toBeInTheDocument();
    expect(c.seen("connector.canvas.set")).toEqual([]);
    expect(key).toHaveValue("cv_2");
  });

  it("Connect Google asks Cindro in chat, with the words ready to send", async () => {
    const { history, panel } = await connected(core({ connections: [] }));
    const accounts = await region(panel, "Accounts");
    fireEvent.click(await within(accounts).findByRole("button", { name: "Connect Google" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
    const box = await screen.findByRole("combobox", { name: /Message/ });
    await waitFor(() => { expect(box).toHaveValue("Connect my Google account"); });
  });

  it("while the bots load, Who can use shows no made-up 'no bots'", async () => {
    const c = core();
    c.handle("bots.list", () => c.defer());
    const { panel } = await connected(c);
    const accounts = await region(panel, "Accounts");
    fireEvent.click(await within(accounts).findByRole("button", { name: "Open Google" }));
    expect(within(accounts).queryByText(/No bots/)).toBeNull();
    act(() => { c.seen("bots.list").forEach(() => { c.settle("bots.list", { bots: BOTS }); }); });
    expect(await within(accounts).findByRole("list", { name: "Who can use Google" })).toBeInTheDocument();
  });

  it("an older Core that doesn't know a call: plain words, never its own", async () => {
    const c = core();
    c.handle("connector.github.token.set", () => ({ error: { code: "unknown_method", message: "unknown method: connector.github.token.set" } }));
    const { panel } = await connected(c);
    const accounts = await region(panel, "Accounts");
    fireEvent.click(await within(accounts).findByRole("button", { name: "Connect GitHub" }));
    const form = within(accounts).getByRole("group", { name: "Connect GitHub" });
    fireEvent.change(within(form).getByLabelText("GitHub key"), { target: { value: "ghp_z" } });
    fireEvent.click(within(form).getByRole("button", { name: "Connect" }));
    expect(await within(form).findByText("This can only be done on your computer.")).toBeInTheDocument();
    expect(panel.textContent).not.toMatch(/unknown method|connector\./);
  });
});

describe("Tool connections", () => {
  it("lists only its own rows, with where they run; the switch turns one off", async () => {
    const { c, panel } = await connected();
    const t = await tools(panel);
    const list = within(t).getByRole("list", { name: "Tool connections" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    expect(within(list).queryByText(/google-gmail|cli:|Web Research/)).toBeNull();
    expect(within(list).getByText("On this computer")).toBeInTheDocument();
    expect(within(list).getByText("search.example.com")).toBeInTheDocument();
    const sw = within(list).getByRole("switch", { name: "Files" });
    expect(sw).toHaveAttribute("aria-checked", "true");
    fireEvent.click(sw);
    await waitFor(() => { expect(sent(c, "mcp.set_enabled")).toEqual([{ id: "files", enabled: false }]); });
    await waitFor(() => { expect(c.seen("mcp.list").length).toBeGreaterThan(1); });
  });

  it("the built-in one is Built into Cindro, with no switch in Simple; Detailed shows its switch", async () => {
    const { panel } = await connected();
    const t = await tools(panel);
    const list = within(t).getByRole("list", { name: "Tool connections" });
    expect(within(list).getByText("Built into Cindro")).toBeInTheDocument();
    expect(within(list).queryByText(/127\.0\.0\.1/)).toBeNull();
    expect(within(list).queryByRole("switch", { name: "Computer Use" })).toBeNull();
  });

  it("Detailed shows the built-in one's switch", async () => {
    const { panel } = await connected(core({ detail: "detailed" }));
    const t = await tools(panel);
    const list = within(t).getByRole("list", { name: "Tool connections" });
    expect(await within(list).findByRole("switch", { name: "Computer Use" })).toBeInTheDocument();
  });

  it("a row shows one thing to touch; Test and Remove are under More", async () => {
    const { panel } = await connected();
    const t = await tools(panel);
    const list = within(t).getByRole("list", { name: "Tool connections" });
    expect(within(list).queryByRole("button", { name: "Test Files" })).toBeNull();
    moreFor(list, "Files");
    expect(within(list).getByRole("button", { name: "Test Files" })).toBeInTheDocument();
    expect(within(list).getByRole("button", { name: "Remove Files" })).toBeInTheDocument();
    expect(within(list).getByRole("button", { name: "Less for Files" })).toBeInTheDocument();
  });

  it("Test says it works with its tools, or that it didn't answer, with Core's words only in Detailed", async () => {
    const { panel } = await connected();
    const t = await tools(panel);
    const list = within(t).getByRole("list", { name: "Tool connections" });
    moreFor(list, "Files");
    fireEvent.click(within(list).getByRole("button", { name: "Test Files" }));
    expect(await within(list).findByText("Works · 3 tools")).toBeInTheDocument();
    moreFor(list, "Search");
    fireEvent.click(within(list).getByRole("button", { name: "Test Search" }));
    expect(await within(list).findByText("Didn't answer.")).toBeInTheDocument();
    expect(within(list).queryByText(/JSON-RPC/)).toBeNull();
    expect(within(list).getByRole("button", { name: "Test Search again" })).toBeInTheDocument();
  });

  it("a test that didn't answer offers Ask Cindro, with the words ready to send", async () => {
    const { history, panel } = await connected();
    const t = await tools(panel);
    const list = within(t).getByRole("list", { name: "Tool connections" });
    moreFor(list, "Search");
    fireEvent.click(within(list).getByRole("button", { name: "Test Search" }));
    fireEvent.click(await within(list).findByRole("button", { name: "Ask Cindro about Search" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
    const box = await screen.findByRole("combobox", { name: /Message/ });
    await waitFor(() => { expect(box).toHaveValue("Help me fix the tool connection Search: it didn't answer when tested."); });
  });

  it("in Detailed, a failed Test also shows Core's words, in plain words", async () => {
    const { panel } = await connected(core({ detail: "detailed" }));
    const t = await tools(panel);
    const list = within(t).getByRole("list", { name: "Tool connections" });
    moreFor(list, "Search");
    fireEvent.click(within(list).getByRole("button", { name: "Test Search" }));
    expect(await within(list).findByText(/no JSON-RPC result for tools\/list \(tool connection exited\)/)).toBeInTheDocument();
  });

  it("Remove gives Undo, which adds it again under its own name", async () => {
    const { c, link, panel } = await connected();
    const spy = vi.spyOn(link, "callRaw");
    const t = await tools(panel);
    const list = within(t).getByRole("list", { name: "Tool connections" });
    moreFor(list, "Files");
    fireEvent.click(within(list).getByRole("button", { name: "Remove Files" }));
    await waitFor(() => { expect(sent(c, "mcp.remove")).toEqual([{ id: "files" }]); });
    const status = await screen.findByRole("status", { name: /Removed Files/ });
    fireEvent.click(within(status).getByRole("button", { name: "Undo" }));
    await waitFor(() => { expect(sent(c, "mcp.add")).toEqual([{ name: "Files", transport: "stdio", endpoint: "node files.mjs", enabled: true, risk: "medium" }]); });
    expect(optsOf(spy, "mcp.add")).toEqual([expect.objectContaining({ reason: "Add the tool connection Files" })]);
  });

  it("an Undo Core holds says it is waiting for your phone", async () => {
    const { panel } = await connected(core({ add: () => AWAIT("sec_undo") }));
    const t = await tools(panel);
    const list = within(t).getByRole("list", { name: "Tool connections" });
    moreFor(list, "Files");
    fireEvent.click(within(list).getByRole("button", { name: "Remove Files" }));
    const status = await screen.findByRole("status", { name: /Removed Files/ });
    fireEvent.click(within(status).getByRole("button", { name: "Undo" }));
    expect(await screen.findByRole("status", { name: /Waiting for your phone/ })).toBeInTheDocument();
  });

  it("removing one with a key asks first, as its key can't come back", async () => {
    const { c, panel } = await connected();
    const t = await tools(panel);
    const list = within(t).getByRole("list", { name: "Tool connections" });
    moreFor(list, "Search");
    fireEvent.click(within(list).getByRole("button", { name: "Remove Search" }));
    expect(within(t).getByText("This will: delete Search. Its key is not kept.")).toBeInTheDocument();
    expect(c.seen("mcp.remove")).toEqual([]);
    // The confirm takes the focus (its Cancel), and gives it back to Remove.
    expect(within(t).getByRole("button", { name: "Cancel" })).toHaveFocus();
    fireEvent.click(within(t).getByRole("button", { name: "Cancel" }));
    expect(within(list).getByRole("button", { name: "Remove Search" })).toHaveFocus();
    fireEvent.click(within(list).getByRole("button", { name: "Remove Search" }));
    fireEvent.click(within(t).getByRole("button", { name: "Remove" }));
    await waitFor(() => { expect(sent(c, "mcp.remove")).toEqual([{ id: "search" }]); });
  });

  it("adds one that runs on this computer; the form closes and the focus goes back to Add", async () => {
    const { c, panel } = await connected();
    const t = await tools(panel);
    fireEvent.click(within(t).getByRole("button", { name: "Add a tool connection" }));
    const form = within(t).getByRole("group", { name: "New tool connection" });
    const name = within(form).getByRole("textbox", { name: "Name" });
    await waitFor(() => { expect(name).toHaveFocus(); });
    fireEvent.change(name, { target: { value: "Notes" } });
    expect(within(form).getByRole("radio", { name: "On this computer" })).toBeChecked();
    fireEvent.change(within(form).getByRole("textbox", { name: "Command" }), { target: { value: "node notes.mjs" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    await waitFor(() => { expect(sent(c, "mcp.add")).toEqual([{ name: "Notes", transport: "stdio", endpoint: "node notes.mjs" }]); });
    // A retried add is one connection: Core de-duplicates by the request id.
    expect(typeof c.seen("mcp.add")[0]?.request_id).toBe("string");
    await waitFor(() => { expect(within(t).queryByRole("group", { name: "New tool connection" })).toBeNull(); });
    expect(within(t).getByRole("button", { name: "Add a tool connection" })).toHaveFocus();
  });

  it("adds one on the web with a key, sent secure and kept nowhere", async () => {
    const { c, link, panel } = await connected();
    const spy = vi.spyOn(link, "callRaw");
    const t = await tools(panel);
    fireEvent.click(within(t).getByRole("button", { name: "Add a tool connection" }));
    const form = within(t).getByRole("group", { name: "New tool connection" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Name" }), { target: { value: "X" } });
    fireEvent.click(within(form).getByRole("radio", { name: "On the web" }));
    fireEvent.change(within(form).getByRole("textbox", { name: "Address" }), { target: { value: "https://x.example.com/mcp" } });
    fireEvent.change(within(form).getByLabelText("Key (optional)"), { target: { value: "sk-123" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    await waitFor(() => { expect(sent(c, "mcp.add")).toEqual([{ name: "X", transport: "http", endpoint: "https://x.example.com/mcp", token: "sk-123" }]); });
    expect(optsOf(spy, "mcp.add")).toEqual([expect.objectContaining({ secure: true, reason: "Add the tool connection X" })]);
    expect(document.body.innerHTML).not.toContain("sk-123");
    expect(kept()).not.toContain("sk-123");
  });

  it("an address that isn't https (or this computer) is caught before the key is taken", async () => {
    const { c, panel } = await connected();
    const t = await tools(panel);
    fireEvent.click(within(t).getByRole("button", { name: "Add a tool connection" }));
    const form = within(t).getByRole("group", { name: "New tool connection" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Name" }), { target: { value: "X" } });
    fireEvent.click(within(form).getByRole("radio", { name: "On the web" }));
    fireEvent.change(within(form).getByRole("textbox", { name: "Address" }), { target: { value: "http://x.example.com/mcp" } });
    const key = within(form).getByLabelText("Key (optional)");
    fireEvent.change(key, { target: { value: "sk-9" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    expect(await within(form).findByText("The address must start with https://")).toBeInTheDocument();
    expect(c.seen("mcp.add")).toEqual([]);
    expect(key).toHaveValue("sk-9");
  });

  it("Core's refusal shows in plain words and keeps the form open", async () => {
    const { panel } = await connected(core({ add: () => ({ error: { code: "bad_request", message: "refused: that address is private / link-local (SSRF guard)" } }) }));
    const t = await tools(panel);
    fireEvent.click(within(t).getByRole("button", { name: "Add a tool connection" }));
    const form = within(t).getByRole("group", { name: "New tool connection" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Name" }), { target: { value: "X" } });
    fireEvent.click(within(form).getByRole("radio", { name: "On the web" }));
    fireEvent.change(within(form).getByRole("textbox", { name: "Address" }), { target: { value: "https://10.0.0.5/mcp" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    expect(await within(form).findByText("Cindro won't reach an address on a private network.")).toBeInTheDocument();
  });

  it("a package with a known problem waits for your phone; Core adds it on Allow, nothing is sent again", async () => {
    const held = { ok: false, needs_approval: true, approval_tier: "biometric", reason: "OSV malware advisory: MAL-1", advisory_ids: ["MAL-1"], approval_id: "install-1" };
    const { c, panel } = await connected(core({ add: () => held }));
    const t = await tools(panel);
    fireEvent.click(within(t).getByRole("button", { name: "Add a tool connection" }));
    const form = within(t).getByRole("group", { name: "New tool connection" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Name" }), { target: { value: "Pkg" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "Command" }), { target: { value: "npx bad-pkg" } });
    const add = within(form).getByRole("button", { name: "Add" });
    fireEvent.click(add);
    expect(await within(t).findByText("A known security problem was reported for this package.")).toBeInTheDocument();
    expect(within(t).getByText("Waiting for your phone")).toBeInTheDocument();
    // Pressing Add again while it waits sends nothing.
    fireEvent.click(add);
    expect(c.seen("mcp.add")).toHaveLength(1);
    const before = c.seen("mcp.list").length;
    act(() => { c.emit("approval.resolved", { approval_id: "install-1", decision: "allow", session_id: "", by_device: "admin" }); });
    await waitFor(() => { expect(c.seen("mcp.list").length).toBeGreaterThan(before); });
    await waitFor(() => { expect(within(t).queryByRole("group", { name: "New tool connection" })).toBeNull(); });
    expect(c.seen("mcp.add")).toHaveLength(1);
  });

  it("a package you said no to says so, and Add works again", async () => {
    let n = 0;
    const { c, panel } = await connected(core({ add: () => ({ ok: false, needs_approval: true, reason: "OSV malware advisory: MAL-1", approval_id: `install-${String(++n)}` }) }));
    const t = await tools(panel);
    fireEvent.click(within(t).getByRole("button", { name: "Add a tool connection" }));
    const form = within(t).getByRole("group", { name: "New tool connection" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Name" }), { target: { value: "Pkg" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "Command" }), { target: { value: "npx bad-pkg" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    await within(t).findByText("Waiting for your phone");
    act(() => { c.emit("approval.resolved", { approval_id: "install-1", decision: "deny", session_id: "", by_device: "admin" }); });
    expect(await within(t).findByText("Not added: you said no.")).toBeInTheDocument();
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    await waitFor(() => { expect(c.seen("mcp.add")).toHaveLength(2); });
  });

  it("an Allow that Core couldn't apply shows why and keeps the form", async () => {
    const { c, panel } = await connected(core({ add: () => AWAIT("sec_add") }));
    const t = await tools(panel);
    fireEvent.click(within(t).getByRole("button", { name: "Add a tool connection" }));
    const form = within(t).getByRole("group", { name: "New tool connection" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Name" }), { target: { value: "Pkg" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "Command" }), { target: { value: "npx pkg" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    await within(t).findByText("Waiting for your phone");
    act(() => {
      c.emit("security.configuration_applied", { approval_id: "sec_add", method: "mcp.add", ok: false, error: "refused: the sandbox can't start npx" });
      c.emit("approval.resolved", { approval_id: "sec_add", decision: "allow", session_id: "", by_device: "admin", apply_error: "refused: the sandbox can't start npx" });
    });
    expect(await within(form).findByText(/the sandbox can't start npx/)).toBeInTheDocument();
    expect(within(t).getByRole("group", { name: "New tool connection" })).toBeInTheDocument();
    expect(within(t).queryByText("Waiting for your phone")).toBeNull();
  });

  it("a second hold is followed: the security OK, then Core's install ask, then it lands", async () => {
    const { c, panel } = await connected(core({ add: () => AWAIT("sec_a") }));
    const t = await tools(panel);
    fireEvent.click(within(t).getByRole("button", { name: "Add a tool connection" }));
    const form = within(t).getByRole("group", { name: "New tool connection" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Name" }), { target: { value: "Pkg" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "Command" }), { target: { value: "npx pkg" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add" }));
    await within(t).findByText("Waiting for your phone");
    // Core replays the add on Allow; the replay asks again (an install ask), in this order.
    act(() => {
      c.emit("approval.requested", { approval_id: "install-b", kind: "install", question: "Install MCP server 'Pkg' (pkg) despite an OSV malware advisory (MAL-2)?", options: ["Allow", "Deny"], risk: "high" });
      c.emit("security.configuration_applied", { approval_id: "sec_a", method: "mcp.add", ok: true, error: "" });
      c.emit("approval.resolved", { approval_id: "sec_a", decision: "allow", session_id: "", by_device: "admin" });
    });
    await waitFor(() => { expect(within(t).getByText("Waiting for your phone")).toBeInTheDocument(); });
    expect(within(t).getByRole("group", { name: "New tool connection" })).toBeInTheDocument();
    act(() => { c.emit("approval.resolved", { approval_id: "install-b", decision: "allow", session_id: "", by_device: "admin" }); });
    await waitFor(() => { expect(within(t).queryByRole("group", { name: "New tool connection" })).toBeNull(); });
  });
});

describe("Changed tools", () => {
  it("come first, only for connections that still exist, in plain words; Allow approves that tool", async () => {
    const { c, panel } = await connected();
    const t = await tools(panel);
    const list = within(t).getByRole("list", { name: "Changed tools" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(within(list).getByText("Files · Delete all")).toBeInTheDocument();
    expect(within(list).getByText("New since Files was added")).toBeInTheDocument();
    expect(within(list).getByText("Changed since you allowed it")).toBeInTheDocument();
    fireEvent.click(within(list).getByRole("button", { name: "Allow Delete all from Files" }));
    await waitFor(() => { expect(sent(c, "mcp.pins.approve")).toEqual([{ server_id: "files", tool: "delete_all" }]); });
  });
});

describe("Add-ons", () => {
  it("an installed one switches off and, under More, is removed with Undo", async () => {
    const { c, panel } = await connected();
    const t = await tools(panel);
    const list = within(t).getByRole("list", { name: "Add-ons" });
    fireEvent.click(within(list).getByRole("switch", { name: "Web Research" }));
    await waitFor(() => { expect(sent(c, "plugins.set_enabled")).toEqual([{ id: "web-research", enabled: false }]); });
    moreFor(list, "Web Research");
    fireEvent.click(within(list).getByRole("button", { name: "Remove Web Research" }));
    await waitFor(() => { expect(sent(c, "plugins.remove")).toEqual([{ id: "web-research" }]); });
    const status = await screen.findByRole("status", { name: /Removed Web Research/ });
    fireEvent.click(within(status).getByRole("button", { name: "Undo" }));
    await waitFor(() => { expect(sent(c, "plugins.install")).toEqual([{ id: "web-research" }]); });
  });

  it("Browse shows what an add-on may use in plain words; an unchecked one waits for your phone, and lands", async () => {
    const held = { approval_id: "install-h", approval_tier: "biometric", needs_approval: true, ok: false, permissions: ["filesystem:/tmp/hello-mcp", "network:api.hello.test"], reason: "signing key not trusted: 7591cf30235f09f7", verified: false };
    const { c, panel } = await connected(core({ install: () => held }));
    const t = await tools(panel);
    fireEvent.click(within(t).getByRole("button", { name: "Browse add-ons" }));
    expect(within(t).getByRole("button", { name: "Hide add-ons" })).toBeInTheDocument();
    const more = within(t).getByRole("list", { name: "More add-ons" });
    expect(within(more).getByText("Hello tool")).toBeInTheDocument();
    expect(within(more).getAllByText("Not checked")).toHaveLength(2);
    expect(within(more).getByText("May: read and change files in /tmp/hello-mcp, use the internet (api.hello.test)")).toBeInTheDocument();
    expect(within(more).getByText("May: read files, read and change files, run commands")).toBeInTheDocument();
    const install = within(more).getByRole("button", { name: "Install Hello tool" });
    fireEvent.click(install);
    await waitFor(() => { expect(sent(c, "plugins.install")).toEqual([{ id: "hello-mcp" }]); });
    expect(await within(more).findByText("Waiting for your phone")).toBeInTheDocument();
    expect(within(more).getByText("Cindro couldn't check who made it.")).toBeInTheDocument();
    expect(install).toHaveAttribute("aria-disabled", "true");
    const before = c.seen("plugins.catalog").length;
    act(() => { c.emit("approval.resolved", { approval_id: "install-h", decision: "allow", session_id: "", by_device: "admin" }); });
    await waitFor(() => { expect(c.seen("plugins.catalog").length).toBeGreaterThan(before); });
  });

  it("after a Deny, Install works again", async () => {
    let n = 0;
    const { c, panel } = await connected(core({ install: () => ({ approval_id: `install-${String(++n)}`, needs_approval: true, ok: false, reason: "plugin is not signed by a trusted publisher", verified: false }) }));
    const t = await tools(panel);
    fireEvent.click(within(t).getByRole("button", { name: "Browse add-ons" }));
    const more = within(t).getByRole("list", { name: "More add-ons" });
    const install = within(more).getByRole("button", { name: "Install Git Power Skills" });
    fireEvent.click(install);
    await within(more).findByText("Waiting for your phone");
    act(() => { c.emit("approval.resolved", { approval_id: "install-1", decision: "deny", session_id: "", by_device: "admin" }); });
    expect(await within(more).findByText("Not changed: you said no.")).toBeInTheDocument();
    expect(install).not.toHaveAttribute("aria-disabled");
    fireEvent.click(install);
    await waitFor(() => { expect(c.seen("plugins.install")).toHaveLength(2); });
  });
});

describe("More under Tools & add-ons", () => {
  it("your brains' own tools, tool sharing without a port, and old Google links (which ask first)", async () => {
    const { c, panel } = await connected();
    const t = await tools(panel);
    fireEvent.click(within(t).getByRole("button", { name: "More tools settings" }));
    expect(within(t).getByRole("button", { name: "Fewer tools settings" })).toBeInTheDocument();
    const brains = await within(t).findByRole("list", { name: "Your brains' own tools" });
    fireEvent.click(within(brains).getByRole("switch", { name: "Claude · github" }));
    await waitFor(() => { expect(sent(c, "mcp.cli_set_enabled")).toEqual([{ brain: "claude", name: "github", enabled: true }]); });
    expect(await within(t).findByText("Your brains can use these tools · 2 open chats")).toBeInTheDocument();
    expect(within(t).queryByText(/8797|\bport\b/i)).toBeNull();
    const old = within(t).getByRole("list", { name: "Old Google links" });
    fireEvent.click(within(old).getByRole("button", { name: "Remove the old Gmail link" }));
    expect(within(old).getByText("This will: delete the old Gmail sign-in Cindro kept. It can't be undone.")).toBeInTheDocument();
    expect(c.seen("connectors.remove")).toEqual([]);
    expect(within(old).getByRole("button", { name: "Cancel" })).toHaveFocus();
    fireEvent.click(within(old).getByRole("button", { name: "Cancel" }));
    expect(within(old).getByRole("button", { name: "Remove the old Gmail link" })).toHaveFocus();
    fireEvent.click(within(old).getByRole("button", { name: "Remove the old Gmail link" }));
    fireEvent.click(within(old).getByRole("button", { name: "Remove" }));
    await waitFor(() => { expect(sent(c, "connectors.remove")).toEqual([{ service: "gmail" }]); });
  });
});

describe("keyboard", () => {
  it("arrow keys move through the account rows", async () => {
    const { panel } = await connected();
    const accounts = await region(panel, "Accounts");
    const first = await within(accounts).findByRole("button", { name: "Open Google" });
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(within(accounts).getByRole("button", { name: "Connect GitHub" })).toHaveFocus();
    fireEvent.keyDown(document.activeElement ?? first, { key: "ArrowUp" });
    expect(first).toHaveFocus();
  });
});

describe("on a phone (TierGate)", () => {
  it("a change asks for the fingerprint; refusing sends nothing and says so", async () => {
    const c = phoneCore(core());
    const link = new PhoneLink(c, { outbox: memoryStore() });
    link.confirm.mockResolvedValueOnce(false);
    const { panel } = await connected(c, link);
    const accounts = await google(panel);
    const forge = await changeFor(accounts, "Forge");
    fireEvent.click(within(forge).getByRole("switch", { name: "Read calendar" }));
    await waitFor(() => { expect(link.confirm).toHaveBeenCalledWith("Let Forge read calendar"); });
    expect(await within(forge).findByText("Not changed: your fingerprint wasn't confirmed.")).toBeInTheDocument();
    expect(c.seen("connector.grant")).toEqual([]);
  });

  it("a held change on the phone waits for the fingerprint", async () => {
    const c = phoneCore(core({ grant: () => AWAIT("sec_p") }));
    const link = new PhoneLink(c, { outbox: memoryStore() });
    link.confirm.mockResolvedValue(true);
    const { panel } = await connected(c, link);
    const accounts = await google(panel);
    const forge = await changeFor(accounts, "Forge");
    fireEvent.click(within(forge).getByRole("switch", { name: "Read calendar" }));
    expect(await within(forge).findByText("Waiting for your fingerprint")).toBeInTheDocument();
  });

  it("Tools & add-ons loads on a phone, asking nothing Core doesn't route there", async () => {
    const c = phoneCore(core());
    const link = new PhoneLink(c, { outbox: memoryStore() });
    const { panel } = await connected(c, link);
    const t = await region(panel, "Tools & add-ons");
    expect(await within(t).findByText("3 tool connections · 2 add-ons")).toBeInTheDocument();
    await tools(panel);
    expect(within(t).queryByRole("list", { name: "Changed tools" })).toBeNull();
    expect(within(t).queryByRole("button", { name: "More tools settings" })).toBeNull();
    expect(within(t).getByRole("list", { name: "Add-ons" })).toBeInTheDocument();
    for (const m of PHONE_UNROUTED) expect(c.seen(m), m).toEqual([]);
  });
});
