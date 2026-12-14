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

/** Sharing as Core answers it: model-facing labels, Core's ids and types (ControlServerDeviceProvider). */
function sharingAnswer(choices: Obj = { windows_chrome: "off", windows_terminal: "ask" }, extra: Obj = {}) {
  return {
    devices: [
      {
        device_id: "self1",
        name: "Home PC",
        lend: { provider_environments: choices, paused: false, ...extra },
        environments: [
          { id: "windows_chrome", type: "isolated", label: "your personal Chrome on your Windows PC", tools: [], ready_tools: 0, local_consent_required: true },
          { id: "windows_terminal", type: "native", label: "PowerShell/CMD on your Windows PC", tools: [], ready_tools: 2, local_consent_required: false },
        ],
      },
    ],
    bots: [],
  };
}

interface Opts {
  devices?: Obj[];
  lend?: Obj;
  lendGet?: (p: Obj) => unknown;
  lendSet?: (p: Obj) => unknown;
  install?: (p: Obj) => unknown;
  sharing?: boolean;
  sharingStatus?: () => unknown;
  expiresIn?: number;
  pairStart?: (p: Obj) => unknown;
  agents?: () => unknown;
  pending?: () => unknown;
  detail?: "simple" | "detailed";
  payload?: string;
}

function core(opts: Opts = {}) {
  let devices = opts.devices ?? [LAPTOP, PHONE];
  let lend: Obj = { ...LEND, ...opts.lend };
  const c = new FakeCore();
  c.handle("ping", () => ({ pong: true }));
  c.handle("session.subscribe", (p) => ({ subscribed: p.session_ids }));
  c.handle("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
  c.handle("bots.list", () => ({ bots: [{ id: "exec", name: "Cindro", kind: "executive", standing_session_id: "s_exec" }] }));
  c.handle("bots.standing", (p) => ({ bot_id: p.id, session_id: `s_${String(p.id)}` }));
  c.handle("jobs.list", () => ({ jobs: [] }));
  c.handle("approval.pending", () => (opts.pending ? opts.pending() : { approvals: [] }));
  c.handle("question.list", () => ({ questions: [] }));
  c.handle("phone.calls.list", () => ({ live: [] }));
  c.handle("status.get", () => ({ version: "1.4.2" }));
  c.handle("onboarding.get", () => ({ version: 2, phase: "completed", done: true, objectives: {} }));
  c.handle("settings.get", () => ({ api_keys_set: {}, user_name: "Sam", assistant_name: "Cindro" }));
  c.handle("ui.prefs.get", () => ({ detail: opts.detail ?? "simple", motion: "full", theme: "dark", screens: {}, pins: [], rev: 1 }));
  c.handle("session.history", (p) => ({ events: [], session: { id: p.session_id, model: "m", brain: "api", state: "idle" }, last_seq: -1 }));
  // P03's sections share the tile: answer them as a fresh Core would.
  c.handle("connector.list", () => ({ connections: [], grants: {}, scopes: [], google_oauth_configured: false }));
  c.handle("mcp.list", () => ({ servers: [] }));
  c.handle("plugins.catalog", () => ({ plugins: [] }));
  c.handle("mcp.pins.list", () => ({ pins: {} }));
  c.handle("devices.overview", () => ({ server: { id: "server", name: "Home PC", kind: "server", online: true }, devices, machines: [], work_waiting: 0 }));
  c.handle("devices.lend.get", (p) => (opts.lendGet ? opts.lendGet(p) : { lend }));
  c.handle("devices.lend.set", (p) => {
    if (opts.lendSet) return opts.lendSet(p);
    lend = { ...lend, ...(p.patch as Obj) };
    return { lend };
  });
  c.handle("devices.revoke", (p) => {
    devices = devices.filter((x) => x.id !== p.id);
    return { ok: true };
  });
  c.handle("devices.pair_start", (p) =>
    opts.pairStart
      ? opts.pairStart(p)
      : {
          code: "123456",
          payload: opts.payload ?? "jarvis://pair?host=100.64.1.2:8796&code=123456&fp=00112233aabbccdd",
          qr_svg: SVG,
          expires_at: Date.now() + (opts.expiresIn ?? 300_000),
        },
  );
  c.handle("extension.pair_start", () => ({ code: "654321", expires_at: Date.now() + 300_000, control_port: 8795 }));
  c.handle("mcp.provider.self.status", () =>
    opts.sharingStatus
      ? opts.sharingStatus()
      : opts.sharing
        ? sharingAnswer()
        : { error: { code: "forbidden", message: "Configure this computer from its paired Windows app." } },
  );
  c.handle("coding.agents", () => (opts.agents ? opts.agents() : AGENTS));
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

function sharingNative(result: "ok" | "unsupported" | "hang" = "ok") {
  const configure = vi.fn<SharingNative["configure"]>(() =>
    result === "ok"
      ? Promise.resolve()
      : result === "hang"
        ? new Promise<void>(() => undefined)
        : Promise.reject(Object.assign(new Error("unsupported"), { code: "unsupported" })),
  );
  return { configure };
}

async function connected(c: FakeCore, opts: { link?: FakeLink; sharing?: SharingNative; url?: string } = {}) {
  const link = opts.link ?? new FakeLink(c, { outbox: memoryStore() });
  const history = createMemoryHistory({ initialEntries: [opts.url ?? "/home?sheet=connected"] });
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
    fireEvent.click(within(lend).getByRole("switch", { name: "Real computer (asks you every time)" }));
    await waitFor(() => { expect(sent(c, "devices.lend.set")[1]).toEqual({ device_id: "lap1", patch: { real: "ask" } }); });
  });

  it("a change Core holds waits for your OK, then reads again once it's applied", async () => {
    const { c, panel } = await connected(core({ lendSet: () => AWAIT }).c);
    const r = await devices(panel);
    const lend = await laptop(r);
    await waitFor(() => { expect(c.seen("devices.lend.get")).toHaveLength(1); });
    fireEvent.click(within(lend).getByRole("switch", { name: "Desktop" }));
    // Never shown as done: the switch waits (DESIGN Toggle3's third state) until Core applies it.
    expect(await within(lend).findByText("Waiting for your OK")).toBeInTheDocument();
    expect(within(lend).getByRole("switch", { name: "Desktop" })).toHaveAttribute("aria-busy", "true");
    act(() => { c.emit("security.configuration_applied", { approval_id: "sec_1", method: "devices.lend.set", ok: true, error: "" }); });
    await waitFor(() => { expect(c.seen("devices.lend.get").length).toBeGreaterThan(1); });
    await waitFor(() => { expect(within(lend).queryByText("Waiting for your OK")).toBeNull(); });
  });

  it("a held change you said no to says so", async () => {
    const { c, panel } = await connected(core({ lendSet: () => AWAIT }).c);
    const r = await devices(panel);
    const lend = await laptop(r);
    fireEvent.click(within(lend).getByRole("switch", { name: "Desktop" }));
    await within(lend).findByText("Waiting for your OK");
    act(() => { c.emit("approval.resolved", { approval_id: "sec_1", decision: "deny", session_id: "" }); });
    expect(await within(lend).findByText("Desktop wasn't changed: you said no.")).toBeInTheDocument();
    expect(within(lend).getByRole("switch", { name: "Desktop" })).toHaveAttribute("aria-checked", "false");
  });

  it("a phone sets what bots may use on the phone itself", async () => {
    const { panel } = await connected(core().c);
    const r = await devices(panel);
    const pixel = within(within(r).getByRole("list", { name: "Devices" })).getAllByRole("listitem")[1] as HTMLElement;
    expect(within(pixel).getByText("Sets this on the phone")).toBeInTheDocument();
    expect(within(pixel).queryByRole("button", { name: "Open Pixel" })).toBeNull();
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
    const { panel } = await connected(core({ expiresIn: 1200 }).c);
    const r = await devices(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Add a phone" }));
    const add = await within(r).findByRole("group", { name: "Add a phone" });
    expect(await within(add).findByText("This code ran out.", {}, { timeout: 4000 })).toBeInTheDocument();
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
    expect(within(add).getByText("100.64.1.2:8796")).toBeInTheDocument();
  });

  it("the browser extension gets a code to paste", async () => {
    const { c, panel } = await connected(core().c);
    const r = await devices(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Browser extension" }));
    await waitFor(() => { expect(sent(c, "extension.pair_start")).toEqual([{}]); });
    expect(await within(r).findByText("654 321")).toBeInTheDocument();
    expect(within(r).getByText("Paste it in the Cindro extension.")).toBeInTheDocument();
  });

  it("on another computer: no extension code and no Add a computer, with the one host-only note", async () => {
    const c = core().c;
    const { panel } = await connected(c, { link: deviceLink(c, "client") });
    const r = await devices(panel);
    expect(within(r).queryByRole("button", { name: "Browser extension" })).toBeNull();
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
    const chrome = within(list).getByRole("switch", { name: "Let other devices use your Chrome" });
    expect(chrome).toHaveAttribute("aria-checked", "false");
    expect(within(list).getByRole("switch", { name: "Let other devices use PowerShell" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(chrome);
    await waitFor(() => { expect(native.configure).toHaveBeenCalledWith({ environments: { windows_chrome: "ask" } }); });
  });

  it("without the Windows app it says Sharing needs it", async () => {
    const { panel } = await connected(core({ sharing: true }).c, { sharing: sharingNative("unsupported") });
    const r = await devices(panel);
    const list = await within(r).findByRole("list", { name: "Sharing on this computer" });
    fireEvent.click(within(list).getByRole("switch", { name: "Let other devices use your Chrome" }));
    expect(await within(r).findByText("Sharing is set up from the Cindro app on Windows.")).toBeInTheDocument();
  });
});

describe("Coding agents", () => {
  it("lists each agent with installed and signed in", async () => {
    const { panel } = await connected(core().c);
    const r = await coding(panel);
    const list = within(r).getByRole("list", { name: "Coding agents on Work laptop" });
    expect(within(list).getByText("Installed · Not signed in")).toBeInTheDocument();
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
    expect(await within(r).findByText("Codex installed")).toBeInTheDocument();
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
    expect(within(r).queryByRole("button", { name: "Browser extension" })).toBeNull();
    expect(within(r).queryByRole("button", { name: "More for Work laptop" })).toBeNull();
    expect(c.seen("mcp.provider.self.status")).toEqual([]);
    expect(within(r).getAllByText("Change on a computer")).toHaveLength(1);
    expect(within(r).queryByRole("button", { name: "Open Work laptop" })).toBeNull();
    expect(within(r).queryByRole("switch", { name: "Files" })).toBeNull();
  });
});

// ------------------------------------------------------------------ review fixes (P04)

const HELD = { needs_approval: true, pending_approval: true, applied: false, state: "awaiting_authorization" };

describe("held changes (review fixes)", () => {
  it("Core's error ends a held change, and an empty error still says what happened", async () => {
    let n = 0;
    const { c, panel } = await connected(core({ lendSet: () => ({ ...HELD, approval_id: `sec_${String(++n)}` }) }).c);
    const lend = await laptop(await devices(panel));
    fireEvent.click(within(lend).getByRole("switch", { name: "Desktop" }));
    await within(lend).findByText("Waiting for your OK");
    act(() => { c.emit("security.configuration_applied", { approval_id: "sec_1", method: "devices.lend.set", ok: false, error: "disk full" }); });
    expect(await within(lend).findByText("Desktop wasn't changed: disk full")).toBeInTheDocument();
    fireEvent.click(within(lend).getByRole("switch", { name: "Files" }));
    await within(lend).findByText("Waiting for your OK");
    act(() => { c.emit("security.configuration_applied", { approval_id: "sec_2", method: "devices.lend.set", ok: false, error: "" }); });
    expect(await within(lend).findByText("Files wasn't changed: Cindro Core couldn't apply it.")).toBeInTheDocument();
    expect(within(lend).queryByText(/: $/)).toBeNull();
  });

  it("an allow keeps waiting until Core applies the change", async () => {
    const { c, panel } = await connected(core({ lendSet: () => ({ ...HELD, approval_id: "sec_1" }) }).c);
    const lend = await laptop(await devices(panel));
    fireEvent.click(within(lend).getByRole("switch", { name: "Desktop" }));
    await within(lend).findByText("Waiting for your OK");
    act(() => { c.emit("approval.resolved", { approval_id: "sec_1", decision: "allow", session_id: "" }); });
    await new Promise((r) => setTimeout(r, 50));
    expect(within(lend).getByRole("switch", { name: "Desktop" })).toHaveAttribute("aria-busy", "true");
    act(() => { c.emit("security.configuration_applied", { approval_id: "sec_1", method: "devices.lend.set", ok: true, error: "" }); });
    await waitFor(() => { expect(within(lend).getByRole("switch", { name: "Desktop" })).not.toHaveAttribute("aria-busy"); });
  });

  it("a held change whose OK ran out says so (Core sends no event for it)", async () => {
    const { c, panel } = await connected(core({ lendSet: () => ({ ...HELD, approval_id: "sec_1" }) }).c);
    const lend = await laptop(await devices(panel));
    fireEvent.click(within(lend).getByRole("switch", { name: "Desktop" }));
    await within(lend).findByText("Waiting for your OK");
    act(() => { c.emit("approval.requested", { approval_id: "sec_1", session_id: "", question: "Change Desktop", created_at: 1000, expires_at: 1300 }); });
    expect(await within(lend).findByText("Desktop wasn't changed: the OK ran out.", {}, { timeout: 3000 })).toBeInTheDocument();
    expect(within(lend).getByRole("switch", { name: "Desktop" })).not.toHaveAttribute("aria-busy");
  });

  it("after a reconnect, a held change Core no longer lists has run out", async () => {
    const { c, link, panel } = await connected(core({ lendSet: () => ({ ...HELD, approval_id: "sec_1" }) }).c);
    const lend = await laptop(await devices(panel));
    fireEvent.click(within(lend).getByRole("switch", { name: "Desktop" }));
    await within(lend).findByText("Waiting for your OK");
    act(() => { c.drop(); });
    await act(async () => { await link.retryNow(); });
    expect(await within(lend).findByText("Desktop wasn't changed: the OK ran out.")).toBeInTheDocument();
  });

  it("two held switches wait on their own OKs", async () => {
    let n = 0;
    const { c, panel } = await connected(core({ lendSet: () => ({ ...HELD, approval_id: `sec_${String(++n)}` }) }).c);
    const lend = await laptop(await devices(panel));
    fireEvent.click(within(lend).getByRole("switch", { name: "Desktop" }));
    await waitFor(() => { expect(within(lend).getByRole("switch", { name: "Desktop" })).toHaveAttribute("aria-busy", "true"); });
    fireEvent.click(within(lend).getByRole("switch", { name: "Files" }));
    await waitFor(() => { expect(within(lend).getByRole("switch", { name: "Files" })).toHaveAttribute("aria-busy", "true"); });
    act(() => { c.emit("approval.resolved", { approval_id: "sec_2", decision: "deny", session_id: "" }); });
    expect(await within(lend).findByText("Files wasn't changed: you said no.")).toBeInTheDocument();
    expect(within(lend).getByRole("switch", { name: "Desktop" })).toHaveAttribute("aria-busy", "true");
  });

  it("the fingerprint prompt names the switch in plain words", async () => {
    const c = core().c;
    const link = new FakeLink(c, { outbox: memoryStore() });
    const call = vi.spyOn(link, "call");
    const { panel } = await connected(c, { link });
    const lend = await laptop(await devices(panel));
    fireEvent.click(within(lend).getByRole("switch", { name: "Run commands" }));
    await waitFor(() => { expect(call).toHaveBeenCalledWith("devices.lend.set", { device_id: "lap1", patch: { exec: true } }, { reason: "Change Run commands on Work laptop" }); });
  });
});

describe("what bots may use (review fixes)", () => {
  it("the closed row says what bots may use there", async () => {
    const { panel } = await connected(core().c);
    const r = await devices(panel);
    expect(await within(r).findByText("Bots may use Claude Code")).toBeInTheDocument();
  });

  it("a paused computer says bots use nothing there, and Resume asks Core", async () => {
    const { c, panel } = await connected(core({ lend: { paused: true, files: true } }).c);
    const r = await devices(panel);
    expect(await within(r).findByText("Paused · bots use nothing")).toBeInTheDocument();
    const lend = await laptop(r);
    expect(within(lend).getByText("Paused: bots use nothing on Work laptop until you resume.")).toBeInTheDocument();
    fireEvent.click(within(lend).getByRole("button", { name: "Resume" }));
    await waitFor(() => { expect(sent(c, "devices.lend.set")).toEqual([{ device_id: "lap1", patch: { paused: false } }]); });
  });

  it("each switch says what it lets a bot do", async () => {
    const { panel } = await connected(core().c);
    const lend = await laptop(await devices(panel));
    expect(within(lend).getByRole("switch", { name: "Run commands" })).toHaveAccessibleDescription("Run programs in a terminal");
    expect(within(lend).getByRole("switch", { name: "Real computer (asks you every time)" })).toHaveAccessibleDescription("Your own mouse, keys and screen.");
  });

  it("a refusal shows Core's words with Retry, never an endless outline", async () => {
    const { panel } = await connected(core({ lendGet: () => ({ error: { code: "forbidden", message: "Only the computer's owner can see this." } }) }).c);
    const r = await devices(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Open Work laptop" }));
    expect(await within(r).findByText("Only the computer's owner can see this.")).toBeInTheDocument();
    expect(within(r).getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("reads PC and virtual machine kinds, and work waiting", async () => {
    const { panel } = await connected(
      core({ devices: [{ ...LAPTOP, id: "pc1", name: "Studio PC", kind: "pc", work_waiting: 2 }, { ...LAPTOP, id: "vm1", name: "Lab VM", kind: "vm", online: false }] }).c,
    );
    const r = await devices(panel);
    expect(within(r).getByText("PC · Online · 2 waiting")).toBeInTheDocument();
    expect(within(r).getByText("Virtual machine · Offline")).toBeInTheDocument();
  });

  it("with no devices, the adds are right there (no Open to find them)", async () => {
    const { panel } = await connected(core({ devices: [] }).c);
    const r = await region(panel, "Devices");
    expect(await within(r).findByText("No devices yet")).toBeInTheDocument();
    expect(within(r).queryByRole("button", { name: "Open Devices" })).toBeNull();
    expect(within(r).getByRole("button", { name: "Add a phone" })).toBeInTheDocument();
    expect(within(r).getByRole("button", { name: "Add a computer" })).toBeInTheDocument();
  });

  it("the tile opens with at most twelve things to touch", async () => {
    const { panel } = await connected(core().c);
    await within(await region(panel, "Devices")).findByText("2 devices · 1 online");
    expect(within(panel).getAllByRole("button").length).toBeLessThanOrEqual(12);
  });
});

describe("pairing codes (review fixes)", () => {
  it("a code Core holds for your OK waits, never shows an empty or ran-out code", async () => {
    const { c, panel } = await connected(core({ pairStart: () => ({ ...HELD, approval_id: "sec_p" }) }).c);
    const r = await devices(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Add a phone" }));
    const add = await within(r).findByRole("group", { name: "Add a phone" });
    expect(await within(add).findByText("Waiting for your OK to make a code.")).toBeInTheDocument();
    expect(within(add).queryByText("This code ran out.")).toBeNull();
    expect(within(add).queryByRole("timer")).toBeNull();
    expect(within(add).queryByTestId("pair-code")).toBeNull();
    act(() => { c.emit("security.configuration_applied", { approval_id: "sec_p", method: "devices.pair_start", ok: true, error: "" }); });
    expect(await within(add).findByText("You said OK, but Cindro Core can't show the code here yet.")).toBeInTheDocument();
    expect(within(add).getByRole("button", { name: "Ask Cindro" })).toBeInTheDocument();
  });

  it("a held code you said no to says so and offers a new one", async () => {
    const { c, panel } = await connected(core({ pairStart: () => ({ ...HELD, approval_id: "sec_p" }) }).c);
    const r = await devices(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Add a phone" }));
    const add = await within(r).findByRole("group", { name: "Add a phone" });
    await within(add).findByText("Waiting for your OK to make a code.");
    act(() => { c.emit("approval.resolved", { approval_id: "sec_p", decision: "deny", session_id: "" }); });
    expect(await within(add).findByText("No code: you said no.")).toBeInTheDocument();
    expect(within(add).getByRole("button", { name: "New code" })).toBeInTheDocument();
  });

  it("a late answer for an earlier code is never shown", async () => {
    const k: { c: FakeCore } = core({ pairStart: (p) => (p.role === "phone" ? k.c.defer() : {}) });
    const { c, panel } = await connected(k.c);
    const r = await devices(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Add a phone" }));
    await waitFor(() => { expect(c.seen("devices.pair_start")).toHaveLength(1); });
    fireEvent.click(within(r).getByRole("button", { name: "Add a phone" }));
    fireEvent.click(within(r).getByRole("button", { name: "Browser extension" }));
    expect(await within(r).findByText("654 321")).toBeInTheDocument();
    act(() => { c.settle("devices.pair_start", { code: "111222", payload: "", qr_svg: "", expires_at: Date.now() + 300_000 }); });
    await new Promise((res) => setTimeout(res, 50));
    expect(within(r).queryByText("111 222")).toBeNull();
    expect(within(r).getByText("654 321")).toBeInTheDocument();
  });

  it("the code card has a ring, Copy (digits only) and Close", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const { panel } = await connected(core().c);
    const r = await devices(panel);
    const trigger = within(r).getByRole("button", { name: "Add a phone" });
    fireEvent.click(trigger);
    const add = await within(r).findByRole("group", { name: "Add a phone" });
    await within(add).findByText("123 456");
    expect(add.querySelector("[data-ring] circle[stroke-dashoffset]")).not.toBeNull();
    fireEvent.click(within(add).getByRole("button", { name: "Copy the code" }));
    await waitFor(() => { expect(writeText).toHaveBeenCalledWith("123456"); });
    fireEvent.click(within(add).getByRole("button", { name: "Close Add a phone" }));
    await waitFor(() => { expect(within(r).queryByRole("group", { name: "Add a phone" })).toBeNull(); });
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
  });

  it("Add a computer keeps the port, and a loopback address says it can't be reached", async () => {
    const { panel } = await connected(core({ payload: "jarvis://pair?host=127.0.0.1:8796&code=123456&fp=00" }).c);
    const r = await devices(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Add a computer" }));
    const add = await within(r).findByRole("group", { name: "Add a computer" });
    expect(await within(add).findByText("Other computers can't reach this one yet.")).toBeInTheDocument();
    expect(within(add).queryByText(/127\.0\.0\.1/)).toBeNull();
  });

  it("after a pairing the code is gone for good: Forget the new phone and no old code comes back", async () => {
    const { c, setDevices } = core();
    const { panel } = await connected(c);
    const r = await devices(panel);
    const trigger = within(r).getByRole("button", { name: "Add a phone" });
    fireEvent.click(trigger);
    await within(r).findByRole("group", { name: "Add a phone" });
    setDevices([LAPTOP, PHONE, { ...PHONE, id: "new1", name: "Sam's phone", online: true, state: "online" }]);
    act(() => { c.emit("devices.changed", { device_id: "new1", state: "online", tools: [] }); });
    await within(r).findByText("Sam's phone paired");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    setDevices([LAPTOP, PHONE]);
    act(() => { c.emit("devices.changed", { device_id: "new1", state: "revoked", tools: [] }); });
    await waitFor(() => { expect(within(r).queryByRole("heading", { name: "Sam's phone" })).toBeNull(); });
    expect(within(r).queryByRole("group", { name: "Add a phone" })).toBeNull();
    expect(within(r).queryByText("123 456")).toBeNull();
    fireEvent.click(trigger);
    await waitFor(() => { expect(c.seen("devices.pair_start")).toHaveLength(2); });
  });

  it("on a phone, Add a phone mints a phone code", async () => {
    const c = core().c;
    const { panel } = await connected(c, { link: deviceLink(c, "phone") });
    const r = await devices(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Add a phone" }));
    await waitFor(() => { expect(sent(c, "devices.pair_start")).toEqual([{ role: "phone" }]); });
    expect(await within(r).findByText("123 456")).toBeInTheDocument();
  });
});

describe("focus (review fixes)", () => {
  it("New code keeps focus while the code changes", async () => {
    const { c, panel } = await connected(core().c);
    const r = await devices(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Add a phone" }));
    const add = await within(r).findByRole("group", { name: "Add a phone" });
    await within(add).findByText("123 456");
    const again = within(add).getByRole("button", { name: "New code" });
    again.focus();
    fireEvent.click(again);
    await waitFor(() => { expect(c.seen("devices.pair_start")).toHaveLength(2); });
    await new Promise((res) => setTimeout(res, 50));
    expect(within(add).getByRole("button", { name: "New code" })).toHaveFocus();
  });

  it("New code after the code ran out keeps focus", async () => {
    const { c, panel } = await connected(core({ expiresIn: 1200 }).c);
    const r = await devices(panel);
    fireEvent.click(within(r).getByRole("button", { name: "Add a phone" }));
    const add = await within(r).findByRole("group", { name: "Add a phone" });
    await within(add).findByText("This code ran out.", {}, { timeout: 4000 });
    const again = within(add).getByRole("button", { name: "New code" });
    again.focus();
    fireEvent.click(again);
    await waitFor(() => { expect(c.seen("devices.pair_start")).toHaveLength(2); });
    await within(add).findByText("123 456");
    expect(within(add).getByRole("button", { name: "New code" })).toHaveFocus();
  });

  it("Forget's question starts on Cancel, Cancel goes back, and after Forget the next row has focus", async () => {
    const { c, panel } = await connected(core().c);
    const r = await devices(panel);
    fireEvent.click(within(r).getByRole("button", { name: "More for Work laptop" }));
    const ask = within(r).getByRole("button", { name: "Forget Work laptop" });
    ask.focus();
    fireEvent.click(ask);
    await waitFor(() => { expect(within(r).getByRole("button", { name: "Cancel" })).toHaveFocus(); });
    fireEvent.click(within(r).getByRole("button", { name: "Cancel" }));
    await waitFor(() => { expect(within(r).getByRole("button", { name: "Forget Work laptop" })).toHaveFocus(); });
    fireEvent.click(within(r).getByRole("button", { name: "Forget Work laptop" }));
    fireEvent.click(within(r).getByRole("button", { name: "Forget" }));
    await waitFor(() => { expect(c.seen("devices.revoke")).toHaveLength(1); });
    await waitFor(() => { expect(within(r).getByRole("button", { name: "More for Pixel" })).toHaveFocus(); });
  });

  it("Esc in the code card closes the card, not the sheet, and focus goes back to its button", async () => {
    const { panel } = await connected(core().c);
    const r = await devices(panel);
    const trigger = within(r).getByRole("button", { name: "Add a phone" });
    fireEvent.click(trigger);
    const add = await within(r).findByRole("group", { name: "Add a phone" });
    const again = await within(add).findByRole("button", { name: "New code" });
    again.focus();
    fireEvent.keyDown(again, { key: "Escape" });
    await waitFor(() => { expect(within(r).queryByRole("group", { name: "Add a phone" })).toBeNull(); });
    expect(trigger).toHaveFocus();
    expect(screen.getByRole("dialog", { name: "Cindro" })).toBeInTheDocument();
  });
});

describe("finding Devices (review fixes)", () => {
  it("a search hit for pairing focuses Devices and opens it, without minting a code", async () => {
    const { c } = core();
    const { panel } = await connected(c);
    const d = screen.getByRole("dialog", { name: "Cindro" });
    fireEvent.change(within(d).getByRole("searchbox", { name: "Search settings" }), { target: { value: "pair a" } });
    fireEvent.click(await within(d).findByRole("button", { name: /^Pair a phone/ }));
    const r = await within(await within(d).findByRole("region", { name: "Connected" })).findByRole("region", { name: "Devices" });
    await waitFor(() => { expect(r).toHaveFocus(); });
    expect(within(r).getByRole("button", { name: "Add a phone" })).toBeInTheDocument();
    expect(c.seen("devices.pair_start")).toEqual([]);
    expect(panel).toBeDefined();
  });

  it("the pair card's place (row=pair) opens Devices ready to add a phone", async () => {
    const { panel } = await connected(core().c, { url: "/home?sheet=connected&row=pair" });
    const r = await region(panel, "Devices");
    await waitFor(() => { expect(r).toHaveFocus(); });
    expect(await within(r).findByRole("button", { name: "Add a phone" })).toBeInTheDocument();
  });
});

describe("Sharing (review fixes)", () => {
  it("an environment Core has on shows on, never Off", async () => {
    const native = sharingNative();
    const { panel } = await connected(core({ sharingStatus: () => sharingAnswer({ windows_chrome: "on", windows_terminal: "off" }) }).c, { sharing: native });
    const r = await devices(panel);
    const list = await within(r).findByRole("list", { name: "Sharing on this computer" });
    const chrome = within(list).getByRole("switch", { name: "Let other devices use your Chrome" });
    expect(chrome).toHaveAttribute("aria-checked", "true");
    expect(chrome).toHaveAccessibleDescription("On without asking (set elsewhere). Turn it off to stop.");
    fireEvent.click(chrome);
    await waitFor(() => { expect(native.configure).toHaveBeenCalledWith({ environments: { windows_chrome: "off" } }); });
  });

  it("says when Sharing is off on this computer", async () => {
    const { panel } = await connected(core({ sharingStatus: () => sharingAnswer(undefined, { paused: true }) }).c, { sharing: sharingNative() });
    const r = await devices(panel);
    expect(await within(r).findByText("Sharing is off on this computer.")).toBeInTheDocument();
  });

  it("a computer that shares nothing yet can turn Sharing on", async () => {
    const native = sharingNative();
    const { panel } = await connected(core({ sharingStatus: () => ({ devices: [], bots: [] }) }).c, { sharing: native });
    const r = await devices(panel);
    fireEvent.click(await within(r).findByRole("button", { name: "Turn on Sharing" }));
    await waitFor(() => { expect(native.configure).toHaveBeenCalledWith({ enabled: true }); });
  });

  it("waits while the Windows app works, never shows it done early", async () => {
    const { panel } = await connected(core({ sharing: true }).c, { sharing: sharingNative("hang") });
    const r = await devices(panel);
    const list = await within(r).findByRole("list", { name: "Sharing on this computer" });
    fireEvent.click(within(list).getByRole("switch", { name: "Let other devices use your Chrome" }));
    await waitFor(() => { expect(within(list).getByRole("switch", { name: "Let other devices use your Chrome" })).toHaveAttribute("aria-busy", "true"); });
  });

  it("shows on a paired Windows computer too (a client link)", async () => {
    const c = core({ sharing: true }).c;
    const { panel } = await connected(c, { link: deviceLink(c, "client"), sharing: sharingNative() });
    const r = await devices(panel);
    expect(await within(r).findByRole("list", { name: "Sharing on this computer" })).toBeInTheDocument();
  });
});

const TWO = {
  devices: [
    AGENTS.devices[0],
    {
      device_id: "pc1",
      name: "Studio PC",
      online: false,
      agents: [
        { agent: "claude_code", label: "Claude Code", installed: true, version: "1.1.0", install: "npm", signed_in: true },
        { agent: "codex", label: "Codex", installed: true, version: "0.4.0", install: "npm", signed_in: true },
      ],
      sessions: [],
      shared: true,
    },
  ],
  bots: [],
};

describe("Coding agents (review fixes)", () => {
  it("with no computer, Add a computer opens Devices and makes the code", async () => {
    const { c, panel } = await connected(core({ agents: () => ({ devices: [], bots: [] }) }).c);
    const a = await region(panel, "Coding agents");
    expect(await within(a).findByText("No computer to code on yet")).toBeInTheDocument();
    fireEvent.click(within(a).getByRole("button", { name: "Add a computer" }));
    const r = await region(panel, "Devices");
    expect(await within(r).findByRole("group", { name: "Add a computer" })).toBeInTheDocument();
    await waitFor(() => { expect(sent(c, "devices.pair_start")).toEqual([{ role: "client" }]); });
  });

  it("with no computer on another device, it offers Ask Cindro", async () => {
    const c = core({ agents: () => ({ devices: [], bots: [] }) }).c;
    const { panel, history } = await connected(c, { link: deviceLink(c, "client") });
    const a = await region(panel, "Coding agents");
    fireEvent.click(await within(a).findByRole("button", { name: "Ask Cindro" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
  });

  it("many computers read as a count, with what needs you", async () => {
    const { panel } = await connected(core({ agents: () => TWO }).c);
    const a = await region(panel, "Coding agents");
    expect(await within(a).findByText("3 agents on 2 computers")).toBeInTheDocument();
    expect(within(a).getByText("1 needs sign-in")).toBeInTheDocument();
  });

  it("an offline computer is one line that says how to bring it back", async () => {
    const { panel } = await connected(core({ agents: () => TWO }).c);
    const a = await region(panel, "Coding agents");
    fireEvent.click(await within(a).findByRole("button", { name: "Open Coding agents" }));
    expect(await within(a).findByText("Studio PC is offline · Claude Code, Codex installed")).toBeInTheDocument();
    expect(within(a).getByText("Open Cindro on Studio PC to bring it back.")).toBeInTheDocument();
    expect(within(a).queryByRole("list", { name: "Coding agents on Studio PC" })).toBeNull();
  });

  it("where no bot may code yet, it offers Ask Cindro instead of Install", async () => {
    const { panel, history } = await connected(core({ agents: () => ({ ...AGENTS, devices: [{ ...AGENTS.devices[0], shared: false }] }) }).c);
    const a = await coding(panel);
    expect(within(a).getByText("Bots can't code on Work laptop yet.")).toBeInTheDocument();
    expect(within(a).queryByRole("button", { name: "Install Codex" })).toBeNull();
    fireEvent.click(within(a).getByRole("button", { name: "Ask Cindro" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/team/exec"); });
  });

  it("Core's not_shared comes with Ask Cindro", async () => {
    const { panel } = await connected(core({ install: () => ({ error: { code: "not_shared", message: "Bots can't code on Work laptop yet. Choose which bots may." } }) }).c);
    const a = await coding(panel);
    fireEvent.click(within(a).getByRole("button", { name: "Install Codex" }));
    await within(a).findByText(/Bots can't code on Work laptop yet/);
    expect(within(a).getByRole("button", { name: "Ask Cindro" })).toBeInTheDocument();
  });

  it("an install Core holds for your OK says so, and a no says so", async () => {
    const { c, panel } = await connected(core({ install: (p) => ({ started: true, device_id: p.device_id, agent: p.agent, action: "install", approval_id: "ap_1" }) }).c);
    const a = await coding(panel);
    fireEvent.click(within(a).getByRole("button", { name: "Install Codex" }));
    expect(await within(a).findByText("Waiting for your OK")).toBeInTheDocument();
    expect(within(a).queryByText("Installing…")).toBeNull();
    act(() => { c.emit("coding.install", { device_id: "lap1", agent: "codex", state: "running", action: "install", message: "Waiting for your OK.", approval_id: "ap_1" }); });
    expect(await within(a).findByText("Waiting for your OK.")).toBeInTheDocument();
    act(() => { c.emit("approval.resolved", { approval_id: "ap_1", decision: "deny", session_id: "" }); });
    expect(await within(a).findByText("Not done: you said no.")).toBeInTheDocument();
  });

  it("Install streams Core's lines and hides Install while it runs", async () => {
    const { c, panel } = await connected(core().c);
    const a = await coding(panel);
    fireEvent.click(within(a).getByRole("button", { name: "Install Codex" }));
    await waitFor(() => { expect(c.seen("coding.install")).toHaveLength(1); });
    act(() => { c.emit("coding.install", { device_id: "lap1", agent: "codex", state: "running", action: "install", message: "npm install -g @openai/codex" }); });
    act(() => { c.emit("coding.install", { device_id: "lap1", agent: "codex", state: "running", action: "install", message: "added 1 package" }); });
    const well = await within(a).findByRole("log", { name: "Codex on Work laptop" });
    expect(within(well).getByText("npm install -g @openai/codex")).toBeInTheDocument();
    expect(within(well).getByText("added 1 package")).toBeInTheDocument();
    expect(within(a).queryByRole("button", { name: "Install Codex" })).toBeNull();
  });

  it("a failed install says so plainly, keeps Core's words, and offers Try again", async () => {
    const { c, panel } = await connected(core().c);
    const a = await coding(panel);
    fireEvent.click(within(a).getByRole("button", { name: "Install Codex" }));
    await waitFor(() => { expect(c.seen("coding.install")).toHaveLength(1); });
    act(() => { c.emit("coding.install", { device_id: "lap1", agent: "codex", state: "failed", action: "install", message: "npm ERR! code EACCES" }); });
    expect(await within(a).findByText("Couldn't install Codex on Work laptop.")).toBeInTheDocument();
    expect(within(a).getByText("npm ERR! code EACCES")).toBeInTheDocument();
    fireEvent.click(within(a).getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(c.seen("coding.install")).toHaveLength(2); });
  });

  it("Sign in shows its own progress", async () => {
    const { c, panel } = await connected(core().c);
    const a = await coding(panel);
    fireEvent.click(within(a).getByRole("button", { name: "Sign in to Claude Code" }));
    await waitFor(() => { expect(c.seen("coding.login")).toHaveLength(1); });
    act(() => { c.emit("coding.install", { device_id: "lap1", agent: "claude_code", state: "running", action: "login" }); });
    expect(await within(a).findByText("Signing in…")).toBeInTheDocument();
  });

  it("versions show in Detailed mode only", async () => {
    const { panel } = await connected(core({ detail: "detailed" }).c);
    const a = await coding(panel);
    expect(await within(a).findByText("Installed · 1.2.0 · Not signed in")).toBeInTheDocument();
  });

  it("a refusal shows Core's words with Retry", async () => {
    const { panel } = await connected(core({ agents: () => ({ error: { code: "unknown_method", message: "This Cindro Core has no coding agents yet." } }) }).c);
    const a = await region(panel, "Coding agents");
    expect(await within(a).findByText("This Cindro Core has no coding agents yet.")).toBeInTheDocument();
    expect(within(a).getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });
});
