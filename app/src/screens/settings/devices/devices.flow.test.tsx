/**
 * P04: Settings › Connected — Devices (each device, what bots may use on it, Forget, Add a phone
 * with Core's QR, Add a computer, the browser extension's code, Sharing on a Windows host) and
 * Coding agents (install and sign in, with Core's progress). Core broadcasts devices.changed and
 * coding.*; a held change waits for security.configuration_applied or approval.resolved.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../../app";
import type { SharingNative } from "../../../native/sharing";
import { TierGate } from "../../../protocol/contractC/tierGate";
import type { LinkRole } from "../../../protocol/link/CoreLink";
import { FakeCore, FakeLink } from "../../../protocol/link/FakeLink";
import { memoryStore } from "../../../protocol/outbox";

type Obj = Record<string, unknown>;

const LEND = {
  files: false, desktop: false, provider_computer: false, claude: true, exec: false, real: "never", paused: false,
  revision: 3, apps: [], approved_dirs: [], phone: {}, provider_environments: {},
};
const LAPTOP = { id: "lap1", name: "Work laptop", kind: "laptop", role: "client", platform: "linux", online: true, state: "online", paired_at: 1, last_seen: 1, tools: [], work_waiting: 0 };
const PHONE = { id: "ph1", name: "Pixel", kind: "phone", role: "phone", platform: "android", online: false, state: "offline", paired_at: 1, last_seen: 1, tools: [], work_waiting: 0 };
const AWAIT = { needs_approval: true, pending_approval: true, applied: false, state: "awaiting_authorization", approval_id: "sec_1" };
// Core's SVG as it might arrive: the app must drop the script and the handler, never run them.
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" onload="window.__pwned=1"><script>window.__pwned=2</script><rect width="10" height="10" fill="#000"/></svg>';
const AGENTS = {
  devices: [
    {
      device_id: "lap1",
      name: "Work laptop",
      online: true,
      agents: [
        { agent: "claude_code", label: "Claude Code", installed: true, version: "1.2.0", install: "npm", signed_in: false },
        { agent: "codex", label: "Codex", installed: false, version: "", install: "npm", signed_in: null },
      ],
      sessions: [],
      shared: true,
    },
  ],
  bots: [],
};

interface Opts {
  devices?: Obj[];
  lendSet?: (p: Obj) => unknown;
  install?: (p: Obj) => unknown;
  sharing?: boolean;
  expiresIn?: number;
}

function core(opts: Opts = {}) {
  let devices = opts.devices ?? [LAPTOP, PHONE];
  let lend: Obj = { ...LEND };
  const c = new FakeCore();
  c.handle("ping", () => ({ pong: true }));
  c.handle("session.subscribe", (p) => ({ subscribed: p.session_ids }));
  c.handle("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
  c.handle("bots.list", () => ({ bots: [{ id: "exec", name: "Cindro", kind: "executive", standing_session_id: "s_exec" }] }));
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
  // P03's sections share the tile: answer them as a fresh Core would.
  c.handle("connector.list", () => ({ connections: [], grants: {}, scopes: [], google_oauth_configured: false }));
  c.handle("mcp.list", () => ({ servers: [] }));
  c.handle("plugins.catalog", () => ({ plugins: [] }));
  c.handle("mcp.pins.list", () => ({ pins: {} }));
  c.handle("devices.overview", () => ({ server: { id: "server", name: "Home PC", kind: "server", online: true }, devices, machines: [], work_waiting: 0 }));
  c.handle("devices.lend.get", () => ({ lend }));
  c.handle("devices.lend.set", (p) => {
    if (opts.lendSet) return opts.lendSet(p);
    lend = { ...lend, ...(p.patch as Obj) };
    return { lend };
  });
  c.handle("devices.revoke", (p) => {
    devices = devices.filter((x) => x.id !== p.id);
    return { ok: true };
  });
  c.handle("devices.pair_start", () => ({
    code: "123456",
    payload: "jarvis://pair?host=100.64.1.2:8796&code=123456&fp=00112233aabbccdd",
    qr_svg: SVG,
    expires_at: Date.now() + (opts.expiresIn ?? 300_000),
  }));
  c.handle("extension.pair_start", () => ({ code: "654321", expires_at: Date.now() + 300_000, control_port: 8795 }));
  c.handle("mcp.provider.self.status", () =>
    opts.sharing
      ? {
          devices: [
            {
              device_id: "self1",
              name: "Home PC",
              lend: { provider_environments: { chrome: "off", windows_terminal: "ask" } },
              environments: [
                { id: "chrome", type: "chrome", label: "Chrome", tools: [], ready_tools: 0, local_consent_required: true },
                { id: "windows_terminal", type: "windows_terminal", label: "Terminal", tools: [], ready_tools: 2, local_consent_required: false },
              ],
            },
          ],
          bots: [],
        }
      : { error: { code: "forbidden", message: "Configure this computer from its paired Windows app." } },
  );
  c.handle("coding.agents", () => AGENTS);
  c.handle("coding.install", (p) => (opts.install ? opts.install(p) : { started: true, device_id: p.device_id, agent: p.agent, action: "install" }));
  c.handle("coding.login", (p) => ({ started: true, device_id: p.device_id, agent: p.agent, action: "login" }));
  return {
    c,
    setDevices: (d: Obj[]) => {
      devices = d;
    },
  };
}

/** A paired device of the given role, with Core's tier map. */
function deviceLink(c: FakeCore, role: "client" | "phone") {
  class DeviceLink extends FakeLink {
    readonly confirm = vi.fn<(reason: string) => Promise<boolean>>();
    private readonly tier = new TierGate(new Map([["devices.revoke", "biometric"], ["devices.lend.set", "biometric"]]), { role, confirm: (r) => this.confirm(r) });
    override get role(): LinkRole {
      return role;
    }
    protected override get gate(): TierGate {
      return this.tier;
    }
  }
  return new DeviceLink(c, { outbox: memoryStore() });
}

function sharingNative(result: "ok" | "unsupported" = "ok") {
  const configure = vi.fn<SharingNative["configure"]>(() =>
    result === "ok" ? Promise.resolve() : Promise.reject(Object.assign(new Error("unsupported"), { code: "unsupported" })),
  );
  return { configure };
}

async function connected(c: FakeCore, opts: { link?: FakeLink; sharing?: SharingNative } = {}) {
  const link = opts.link ?? new FakeLink(c, { outbox: memoryStore() });
  const history = createMemoryHistory({ initialEntries: ["/home?sheet=connected"] });
  render(<App link={link} history={history} {...(opts.sharing ? { sharingNative: opts.sharing } : {})} />);
  const d = await screen.findByRole("dialog", { name: "Cindro" });
  const panel = await within(d).findByRole("region", { name: "Connected" });
  return { c, link, panel, history };
}

const region = (panel: HTMLElement, name: string) => within(panel).findByRole("region", { name });
const sent = (c: FakeCore, method: string) =>
  c.seen(method).map((p) => {
    const rest: Obj = { ...p };
    delete rest.request_id;
    return rest;
  });

async function devices(panel: HTMLElement) {
  const r = await region(panel, "Devices");
  fireEvent.click(await within(r).findByRole("button", { name: "Open Devices" }));
  await within(r).findByRole("list", { name: "Devices" });
  return r;
}

async function coding(panel: HTMLElement) {
  const r = await region(panel, "Coding agents");
  fireEvent.click(await within(r).findByRole("button", { name: "Open Coding agents" }));
  await within(r).findByRole("list", { name: "Coding agents on Work laptop" });
  return r;
}

async function laptop(r: HTMLElement) {
  fireEvent.click(within(r).getByRole("button", { name: "Open Work laptop" }));
  return within(r).findByRole("group", { name: "What bots may use on Work laptop" });
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the Connected tile (P04)", () => {
  it("opens short: Devices and Coding agents, one line each, nothing unfolded", async () => {
    const { panel } = await connected(core().c);
    const r = await region(panel, "Devices");
    expect(await within(r).findByText("2 devices · 1 online")).toBeInTheDocument();
    const a = await region(panel, "Coding agents");
    expect(await within(a).findByText("Claude Code on Work laptop")).toBeInTheDocument();
    expect(within(panel).queryByRole("list", { name: "Devices" })).toBeNull();
    expect(within(panel).queryByRole("button", { name: /^Pair a phone/ })).toBeNull();
    expect(within(panel).queryByRole("button", { name: /^Browser extension/ })).toBeNull();
  });

  it("never says MCP, plugin, connector, provider or lend, even fully open", async () => {
    const { panel } = await connected(core({ sharing: true }).c, { sharing: sharingNative() });
    const r = await devices(panel);
    await laptop(r);
    await within(r).findByRole("list", { name: "Sharing on this computer" });
    await coding(panel);
    expect(panel.textContent).not.toMatch(/\bmcp\b|plugin|connector|provider|\blend/i);
  });
});

describe("Devices", () => {
  it("lists each device with its kind and whether it's online", async () => {
    const { panel } = await connected(core().c);
    const r = await devices(panel);
    const list = within(r).getByRole("list", { name: "Devices" });
    const items = within(list).getAllByRole("listitem");
    expect(items.map((i) => within(i).getByRole("heading").textContent)).toEqual(["Work laptop", "Pixel"]);
    expect(within(items[0] as HTMLElement).getByText("Laptop · Online")).toBeInTheDocument();
    expect(within(items[1] as HTMLElement).getByText("Phone · Offline")).toBeInTheDocument();
  });

  it("what bots may use on a computer comes from Core; a switch sends the change and shows Core's answer", async () => {
    const { c, panel } = await connected(core().c);
    const r = await devices(panel);
    const lend = await laptop(r);
    await waitFor(() => { expect(sent(c, "devices.lend.get")).toEqual([{ device_id: "lap1" }]); });
    expect(within(lend).getByRole("switch", { name: "Claude Code" })).toHaveAttribute("aria-checked", "true");
    const files = within(lend).getByRole("switch", { name: "Files" });
    expect(files).toHaveAttribute("aria-checked", "false");
    files.focus();
    fireEvent.click(files);
    await waitFor(() => { expect(sent(c, "devices.lend.set")).toEqual([{ device_id: "lap1", patch: { files: true } }]); });
    await waitFor(() => { expect(within(lend).getByRole("switch", { name: "Files" })).toHaveAttribute("aria-checked", "true"); });
    expect(within(lend).getByRole("switch", { name: "Files" })).toHaveFocus();
    fireEvent.click(within(lend).getByRole("radio", { name: "Ask" }));
    await waitFor(() => { expect(sent(c, "devices.lend.set")[1]).toEqual({ device_id: "lap1", patch: { real: "ask" } }); });
  });

  it("a change Core holds waits for your OK, then reads again once it's applied", async () => {
    const { c, panel } = await connected(core({ lendSet: () => AWAIT }).c);
    const r = await devices(panel);
    const lend = await laptop(r);
    await waitFor(() => { expect(c.seen("devices.lend.get")).toHaveLength(1); });
    fireEvent.click(within(lend).getByRole("switch", { name: "Desktop" }));
    // Never shown as done: the switch waits (DESIGN Toggle3's third state) until Core applies it.
    expect(await within(lend).findByText("Waiting for your fingerprint")).toBeInTheDocument();
    expect(within(lend).getByRole("switch", { name: "Desktop" })).toHaveAttribute("aria-busy", "true");
    act(() => { c.emit("security.configuration_applied", { approval_id: "sec_1", method: "devices.lend.set", ok: true, error: "" }); });
    await waitFor(() => { expect(c.seen("devices.lend.get").length).toBeGreaterThan(1); });
    await waitFor(() => { expect(within(lend).queryByText("Waiting for your fingerprint")).toBeNull(); });
  });

  it("a held change you said no to says so", async () => {
    const { c, panel } = await connected(core({ lendSet: () => AWAIT }).c);
    const r = await devices(panel);
    const lend = await laptop(r);
    fireEvent.click(within(lend).getByRole("switch", { name: "Desktop" }));
    await within(lend).findByText("Waiting for your fingerprint");
    act(() => { c.emit("approval.resolved", { approval_id: "sec_1", decision: "deny", session_id: "" }); });
    expect(await within(lend).findByText("Not changed: you said no.")).toBeInTheDocument();
    expect(within(lend).getByRole("switch", { name: "Desktop" })).toHaveAttribute("aria-checked", "false");
  });

  it("a phone sets what bots may use on the phone itself", async () => {
    const { panel } = await connected(core().c);
    const r = await devices(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Open Pixel" }));
    expect(await within(r).findByText("Pixel sets this on the phone itself.")).toBeInTheDocument();
  });

  it("Forget says what it will do, then revokes and reads the list again", async () => {
    const { c, panel } = await connected(core().c);
    const r = await devices(panel);
    fireEvent.click(within(r).getByRole("button", { name: "More for Work laptop" }));
    fireEvent.click(within(r).getByRole("button", { name: "Forget Work laptop" }));
    expect(within(r).getByText("This will: sign Work laptop out. It has to pair again to come back.")).toBeInTheDocument();
    expect(c.seen("devices.revoke")).toEqual([]);
    const before = c.seen("devices.overview").length;
    fireEvent.click(within(r).getByRole("button", { name: "Forget" }));
    await waitFor(() => { expect(sent(c, "devices.revoke")).toEqual([{ id: "lap1" }]); });
    await waitFor(() => { expect(c.seen("devices.overview").length).toBeGreaterThan(before); });
    await waitFor(() => { expect(within(r).queryByRole("heading", { name: "Work laptop" })).toBeNull(); });
  });
});

describe("Add a phone", () => {
  it("shows Core's QR (without its script), the code and five minutes", async () => {
    const { c, panel } = await connected(core().c);
    const r = await devices(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Add a phone" }));
    const add = await within(r).findByRole("group", { name: "Add a phone" });
    await waitFor(() => { expect(sent(c, "devices.pair_start")).toEqual([{ role: "phone" }]); });
    const qr = await within(add).findByRole("img", { name: "Pairing code to scan" });
    expect(qr.innerHTML).toContain("<rect");
    expect(qr.innerHTML).not.toMatch(/script|onload|__pwned/i);
    expect((window as unknown as Obj).__pwned).toBeUndefined();
    expect(within(add).getByText("123 456")).toBeInTheDocument();
    expect(within(add).getByRole("timer")).toHaveTextContent(/^(5:00|4:5\d)$/);
    fireEvent.click(within(add).getByRole("button", { name: "New code" }));
    await waitFor(() => { expect(c.seen("devices.pair_start")).toHaveLength(2); });
  });

  it("an expired code says so and offers a new one", async () => {
    const { panel } = await connected(core({ expiresIn: -1000 }).c);
    const r = await devices(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Add a phone" }));
    const add = await within(r).findByRole("group", { name: "Add a phone" });
    expect(await within(add).findByText("This code ran out.")).toBeInTheDocument();
    expect(within(add).getByRole("button", { name: "New code" })).toBeInTheDocument();
  });

  it("says when the new phone has paired", async () => {
    const { c, setDevices } = core();
    const { panel } = await connected(c);
    const r = await devices(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Add a phone" }));
    await within(r).findByRole("group", { name: "Add a phone" });
    setDevices([LAPTOP, PHONE, { ...PHONE, id: "new1", name: "Sam's phone", online: true, state: "online" }]);
    act(() => { c.emit("devices.changed", { device_id: "new1", state: "online", tools: [] }); });
    expect(await within(r).findByText("Sam's phone paired")).toBeInTheDocument();
    expect(within(r).queryByRole("group", { name: "Add a phone" })).toBeNull();
  });
});

describe("Add a computer and the browser extension", () => {
  it("Add a computer gives a code and this computer's address", async () => {
    const { c, panel } = await connected(core().c);
    const r = await devices(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Add a computer" }));
    const add = await within(r).findByRole("group", { name: "Add a computer" });
    await waitFor(() => { expect(sent(c, "devices.pair_start")).toEqual([{ role: "client" }]); });
    expect(await within(add).findByText("123 456")).toBeInTheDocument();
    expect(within(add).getByText("100.64.1.2")).toBeInTheDocument();
  });

  it("the browser extension gets a code to paste", async () => {
    const { c, panel } = await connected(core().c);
    const r = await devices(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Get a code for the browser extension" }));
    await waitFor(() => { expect(sent(c, "extension.pair_start")).toEqual([{}]); });
    expect(await within(r).findByText("654 321")).toBeInTheDocument();
    expect(within(r).getByText("Paste it in the Cindro extension.")).toBeInTheDocument();
  });

  it("on another computer: no extension code and no Add a computer, with the one host-only note", async () => {
    const c = core().c;
    const { panel } = await connected(c, { link: deviceLink(c, "client") });
    const r = await devices(panel);
    expect(within(r).queryByRole("button", { name: "Get a code for the browser extension" })).toBeNull();
    expect(within(r).queryByRole("button", { name: "Add a computer" })).toBeNull();
    expect(within(r).getByRole("button", { name: "Add a phone" })).toBeInTheDocument();
    expect(within(panel).getByText("Some options are only on cindro-core itself")).toBeInTheDocument();
  });
});

describe("Sharing (Windows)", () => {
  it("is hidden where Core says this computer can't share", async () => {
    const { c, panel } = await connected(core().c);
    const r = await devices(panel);
    await waitFor(() => { expect(c.seen("mcp.provider.self.status")).toHaveLength(1); });
    expect(within(r).queryByRole("list", { name: "Sharing on this computer" })).toBeNull();
  });

  it("lists what this computer shares; Ask goes through the Windows app", async () => {
    const native = sharingNative();
    const { panel } = await connected(core({ sharing: true }).c, { sharing: native });
    const r = await devices(panel);
    const list = await within(r).findByRole("list", { name: "Sharing on this computer" });
    const chrome = within(list).getByRole("radiogroup", { name: "Chrome" });
    expect(within(chrome).getByRole("radio", { name: "Off" })).toBeChecked();
    expect(within(within(list).getByRole("radiogroup", { name: "Terminal" })).getByRole("radio", { name: "Ask" })).toBeChecked();
    fireEvent.click(within(chrome).getByRole("radio", { name: "Ask" }));
    await waitFor(() => { expect(native.configure).toHaveBeenCalledWith({ environments: { chrome: "ask" } }); });
  });

  it("without the Windows app it says Sharing needs it", async () => {
    const { panel } = await connected(core({ sharing: true }).c, { sharing: sharingNative("unsupported") });
    const r = await devices(panel);
    const list = await within(r).findByRole("list", { name: "Sharing on this computer" });
    fireEvent.click(within(within(list).getByRole("radiogroup", { name: "Chrome" })).getByRole("radio", { name: "Ask" }));
    expect(await within(r).findByText("Sharing is set up from the Cindro app on Windows.")).toBeInTheDocument();
  });
});

describe("Coding agents", () => {
  it("lists each agent with installed and signed in", async () => {
    const { panel } = await connected(core().c);
    const r = await coding(panel);
    const list = within(r).getByRole("list", { name: "Coding agents on Work laptop" });
    expect(within(list).getByText("Installed · 1.2.0 · Not signed in")).toBeInTheDocument();
    expect(within(list).getByText("Not installed")).toBeInTheDocument();
  });

  it("Install shows Core's progress, then reads again", async () => {
    const { c, panel } = await connected(core().c);
    const r = await coding(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Install Codex" }));
    await waitFor(() => { expect(sent(c, "coding.install")).toEqual([{ device_id: "lap1", agent: "codex" }]); });
    act(() => { c.emit("coding.install", { device_id: "lap1", agent: "codex", state: "running", action: "install" }); });
    expect(await within(r).findByText("Installing…")).toBeInTheDocument();
    const before = c.seen("coding.agents").length;
    act(() => { c.emit("coding.install", { device_id: "lap1", agent: "codex", state: "done", action: "install" }); });
    act(() => { c.emit("coding.changed", { device_id: "lap1" }); });
    expect(await within(r).findByText("Done")).toBeInTheDocument();
    await waitFor(() => { expect(c.seen("coding.agents").length).toBeGreaterThan(before); });
  });

  it("a failed install shows Core's words", async () => {
    const { c, panel } = await connected(core().c);
    const r = await coding(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Install Codex" }));
    await waitFor(() => { expect(c.seen("coding.install")).toHaveLength(1); });
    act(() => { c.emit("coding.install", { device_id: "lap1", agent: "codex", state: "failed", action: "install", message: "npm was not found on this laptop" }); });
    expect(await within(r).findByText("npm was not found on this laptop")).toBeInTheDocument();
  });

  it("says when no bot may code there yet", async () => {
    const { panel } = await connected(core({ install: () => ({ error: { code: "not_shared", message: "Bots can't code on Work laptop yet. Choose which bots may." } }) }).c);
    const r = await coding(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Install Codex" }));
    expect(await within(r).findByText(/Bots can't code on Work laptop yet/)).toBeInTheDocument();
  });

  it("Sign in opens the agent's sign-in on that computer", async () => {
    const { c, panel } = await connected(core().c);
    const r = await coding(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Sign in to Claude Code" }));
    await waitFor(() => { expect(sent(c, "coding.login")).toEqual([{ device_id: "lap1", agent: "claude_code" }]); });
  });
});

describe("on a phone", () => {
  it("shows devices without the computer-only parts, and changes nothing about other devices", async () => {
    const c = core().c;
    const { panel } = await connected(c, { link: deviceLink(c, "phone") });
    const r = await devices(panel);
    expect(within(r).queryByRole("button", { name: "Add a computer" })).toBeNull();
    expect(within(r).queryByRole("button", { name: "Get a code for the browser extension" })).toBeNull();
    expect(within(r).queryByRole("button", { name: "More for Work laptop" })).toBeNull();
    expect(c.seen("mcp.provider.self.status")).toEqual([]);
    fireEvent.click(within(r).getByRole("button", { name: "Open Work laptop" }));
    expect(await within(r).findByText("Change this on a computer.")).toBeInTheDocument();
    expect(within(r).queryByRole("switch", { name: "Files" })).toBeNull();
  });
});
