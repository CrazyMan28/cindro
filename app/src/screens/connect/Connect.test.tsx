/**
 * S01 Connect screen: draws machine.ts over a ConnectNative (FEATURES N.remote-core-pairing,
 * N.tailnet-discovery, N.lend-settings, P.devices-lending). DoD: every error has an action.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../app";
import type { ConnectNative, DiscoverResult, Lend, Paired } from "../../native/connect";
import { FakeCore, FakeLink } from "../../protocol/link/FakeLink";
import { memoryStore } from "../../protocol/outbox";

const LEND: Lend = { files: true, desktop: false, claude: true, real: "ask" };
const PAIRED: Paired = { deviceId: "dev-1", sameCore: false, lend: LEND };
const unsupported = () => Promise.reject(Object.assign(new Error("unsupported"), { code: "unsupported" }));

function core() {
  const c = new FakeCore();
  c.handle("ping", () => ({ pong: true }));
  c.handle("status.get", () => ({ version: "1.0.0" }));
  c.handle("ui.prefs.get", () => ({ boot: true, rev: 1 }));
  c.handle("session.subscribe", (p) => ({ subscribed: p.session_ids }));
  c.handle("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
  c.handle("bots.list", () => ({ bots: [] }));
  c.handle("jobs.list", () => ({ jobs: [] }));
  c.handle("approval.pending", () => ({ approvals: [] }));
  c.handle("question.list", () => ({ questions: [] }));
  c.handle("phone.calls.list", () => ({ live: [] }));
  c.handle("devices.overview", () => ({ server: { name: "cindro-core", online: true }, devices: [] }));
  c.handle("mode.get_active", () => ({}));
  return c;
}

function fakeNative(over: Partial<ConnectNative> = {}) {
  const probeLocal = vi.fn(() => Promise.resolve(false));
  const discover = vi.fn((): Promise<DiscoverResult> =>
    Promise.resolve({ servers: [{ host: "cindro-core.tail1.ts.net:8796", name: "cindro-core", reachable: true }] }),
  );
  const pair = vi.fn<ConnectNative["pair"]>(() => Promise.resolve(PAIRED));
  const setLend = vi.fn<ConnectNative["setLend"]>(() => Promise.resolve());
  const openTailscale = vi.fn(unsupported);
  const installMode = vi.fn(unsupported);
  const lendDefaults = vi.fn(unsupported);
  const saved = vi.fn<ConnectNative["saved"]>(() => Promise.resolve(null));
  const forget = vi.fn(() => Promise.resolve());
  const remote = new FakeLink(core(), { outbox: memoryStore() });
  const local = new FakeLink(core(), { outbox: memoryStore() });
  const remoteLink = vi.fn(() => remote);
  const localLink = vi.fn(() => local);
  const native: ConnectNative = {
    platform: "windows",
    canUseLocal: true,
    probeLocal,
    discover,
    pair,
    setLend,
    openTailscale,
    installMode,
    lendDefaults,
    saved,
    forget,
    remoteLink,
    localLink,
    ...over,
  };
  return { native, probeLocal, discover, pair, setLend, openTailscale, installMode, saved, forget, remoteLink, localLink, remote, local };

}

function renderConnect(native: ConnectNative, path = "/connect", link: FakeLink | null = null) {
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App link={link} history={history} connectNative={native} />);
  return history;
}

const main = () => screen.findByRole("main");
const inMain = async () => within(await main());

async function toCode(f: ReturnType<typeof fakeNative>) {
  renderConnect(f.native);
  fireEvent.click(await (await inMain()).findByRole("button", { name: /Another computer/ }));
  fireEvent.click(await (await inMain()).findByRole("button", { name: /cindro-core/ }));
  return (await inMain()).findByLabelText("Pairing code");
}

afterEach(() => { localStorage.clear(); });

describe("Connect", () => {
  it("offers the two tiles on Windows when no local Core answers", async () => {
    const f = fakeNative();
    renderConnect(f.native);
    expect(await (await inMain()).findByRole("button", { name: /On this PC/ })).toBeInTheDocument();
    expect((await inMain()).getByRole("button", { name: /Another computer/ })).toBeInTheDocument();
    expect(f.probeLocal).toHaveBeenCalledTimes(1);
  });

  it("finds the server, pairs with the code, pre-fills what bots may use, and saves it", async () => {
    const f = fakeNative();
    const history = renderConnect(f.native);
    fireEvent.click(await (await inMain()).findByRole("button", { name: /Another computer/ }));
    fireEvent.click(await (await inMain()).findByRole("button", { name: /cindro-core/ }));
    const code = await (await inMain()).findByLabelText("Pairing code");
    fireEvent.change(code, { target: { value: "12345" } });
    fireEvent.click((await inMain()).getByRole("button", { name: "Pair" }));
    await waitFor(() => { expect(f.pair).not.toHaveBeenCalled(); });
    fireEvent.change(code, { target: { value: "123456" } });
    await waitFor(() => { expect(f.pair).toHaveBeenCalledWith("cindro-core.tail1.ts.net:8796", "123456"); });

    // The lend step, pre-filled from what Core has for this device.
    expect(await (await inMain()).findByRole("switch", { name: "Files" })).toBeChecked();
    expect((await inMain()).getByRole("switch", { name: "An isolated desktop" })).not.toBeChecked();
    expect((await inMain()).getByRole("switch", { name: "Claude Code" })).toBeChecked();
    fireEvent.click((await inMain()).getByRole("switch", { name: "An isolated desktop" }));
    fireEvent.click((await inMain()).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(f.setLend).toHaveBeenCalledWith("dev-1", { ...LEND, desktop: true }); });
    await waitFor(() => { expect(history.location.pathname).toBe("/home"); });
  });

  it("explains a missing Tailscale with Get Tailscale and Retry, and says honestly what it can't do yet", async () => {
    const discover = vi.fn(() => Promise.resolve({ error: "missing" as const }));
    const f = fakeNative({ discover });
    renderConnect(f.native);
    fireEvent.click(await (await inMain()).findByRole("button", { name: /Another computer/ }));
    expect(await (await inMain()).findByText(/Tailscale isn't installed/)).toBeInTheDocument();
    fireEvent.click((await inMain()).getByRole("button", { name: "Get Tailscale" }));
    expect(f.openTailscale).toHaveBeenCalledTimes(1);
    expect(await (await inMain()).findByText(/can't open Tailscale yet/)).toBeInTheDocument();
    fireEvent.click((await inMain()).getByRole("button", { name: "Retry" }));
    await waitFor(() => { expect(discover).toHaveBeenCalledTimes(2); });
  });

  it("asks for the address when finding isn't possible here", async () => {
    const f = fakeNative({ discover: vi.fn(() => Promise.resolve({ error: "unsupported" as const })) });
    renderConnect(f.native);
    fireEvent.click(await (await inMain()).findByRole("button", { name: /Another computer/ }));
    const addr = await (await inMain()).findByLabelText("Address");
    expect(addr).toHaveAttribute("placeholder", "cindro-core:8796");
    fireEvent.change(addr, { target: { value: "10.0.0.5:8796" } });
    fireEvent.click((await inMain()).getByRole("button", { name: "Next" }));
    expect(await (await inMain()).findByLabelText("Pairing code")).toBeInTheDocument();
  });

  it("blocks on a changed identity until Pair again or Use this PC", async () => {
    const f = fakeNative({ pair: vi.fn(() => Promise.reject(Object.assign(new Error("fp"), { code: "fp_mismatch" }))) });
    const code = await toCode(f);
    fireEvent.change(code, { target: { value: "123456" } });
    expect(await (await inMain()).findByText(/isn't the cindro-core you paired with/)).toBeInTheDocument();
    expect((await inMain()).getByRole("button", { name: "Pair again" })).toBeInTheDocument();
    expect((await inMain()).getByRole("button", { name: "Use this PC" })).toBeInTheDocument();
    // No third way out while blocked.
    expect((await inMain()).queryByRole("button", { name: "Back to Today" })).toBeNull();
    fireEvent.click((await inMain()).getByRole("button", { name: "Pair again" }));
    expect(await (await inMain()).findByLabelText("Pairing code")).toHaveValue("");
  });

  it("an unreachable server keeps the code and offers Retry", async () => {
    const pair = vi
      .fn<ConnectNative["pair"]>()
      .mockRejectedValueOnce(Object.assign(new Error("down"), { code: "offline" }))
      .mockResolvedValueOnce(PAIRED);
    const f = fakeNative({ pair });
    const code = await toCode(f);
    fireEvent.change(code, { target: { value: "123456" } });
    expect(await (await inMain()).findByText("Couldn't reach cindro-core")).toBeInTheDocument();
    expect((await inMain()).getByLabelText("Pairing code")).toHaveValue("123456");
    fireEvent.click((await inMain()).getByRole("button", { name: "Retry" }));
    await waitFor(() => { expect(pair).toHaveBeenCalledTimes(2); });
    expect(await (await inMain()).findByRole("switch", { name: "Files" })).toBeInTheDocument();
  });

  it("goes straight in, with no screen, when the local Core answers", async () => {
    const f = fakeNative({ probeLocal: vi.fn(() => Promise.resolve(true)) });
    const history = renderConnect(f.native);
    await waitFor(() => { expect(history.location.pathname).toBe("/home"); });
  });
});

// ── S01 review fixes ─────────────────────────────────────────────────────────

describe("no dead ends on this PC", () => {
  it("On this PC with no Core on it says so, with Retry and Another computer", async () => {
    const f = fakeNative({ platform: "linux" });
    renderConnect(f.native);
    fireEvent.click(await (await inMain()).findByRole("button", { name: /On this PC/ }));
    expect(await (await inMain()).findByRole("heading", { name: "No Cindro Core on this PC" })).toBeInTheDocument();
    expect((await inMain()).queryByRole("button", { name: /On this PC/ })).toBeNull();
    expect((await inMain()).getByRole("button", { name: "Retry" })).toBeInTheDocument();
    fireEvent.click((await inMain()).getByRole("button", { name: "Another computer" }));
    await waitFor(() => { expect(f.discover).toHaveBeenCalled(); });
  });

  it("on Windows, Set up this PC says plainly that this version can't yet (N04)", async () => {
    const f = fakeNative();
    renderConnect(f.native);
    fireEvent.click(await (await inMain()).findByRole("button", { name: /On this PC/ }));
    fireEvent.click(await (await inMain()).findByRole("button", { name: "Set up this PC" }));
    expect(f.installMode).toHaveBeenCalledTimes(1);
    expect(await (await inMain()).findByText(/can't set Cindro Core up here yet/)).toBeInTheDocument();
    expect((await inMain()).getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("a connected admin link is this computer's Core: no screen, straight in", async () => {
    const f = fakeNative();
    const link = new FakeLink(core(), { outbox: memoryStore() });
    await link.connect();
    const history = renderConnect(f.native, "/connect", link);
    await waitFor(() => { expect(history.location.pathname).toBe("/home"); });
    expect(f.probeLocal).not.toHaveBeenCalled();
  });
});

describe("pairing errors in plain words, inline, keeping what was typed", () => {
  it("a wrong or expired code (bad_pair_code) keeps the field and says get a new code", async () => {
    const f = fakeNative({ pair: vi.fn(() => Promise.reject(Object.assign(new Error("no"), { code: "bad_pair_code" }))) });
    const code = await toCode(f);
    fireEvent.change(code, { target: { value: "123456" } });
    const alert = await (await inMain()).findByRole("alert");
    expect(alert).toHaveTextContent("That code didn't work");
    expect(alert).not.toHaveTextContent("bad_pair_code");
    // The field is still there, outside the alert, ready for the new code.
    const again = (await inMain()).getByLabelText("Pairing code");
    expect(alert).not.toContainElement(again);
    expect((await inMain()).getByRole("button", { name: "Pair" })).toBeInTheDocument();
  });

  it("a bad address keeps what was typed, with the error beside the field", async () => {
    const f = fakeNative({ discover: vi.fn(() => Promise.resolve({ error: "unsupported" as const })) });
    renderConnect(f.native);
    fireEvent.click(await (await inMain()).findByRole("button", { name: /Another computer/ }));
    const addr = await (await inMain()).findByLabelText("Address");
    fireEvent.change(addr, { target: { value: "http://nope" } });
    fireEvent.click((await inMain()).getByRole("button", { name: "Next" }));
    const alert = await (await inMain()).findByRole("alert");
    expect(alert).toHaveTextContent("That address doesn't look right");
    const kept = (await inMain()).getByLabelText("Address");
    expect(kept).toHaveValue("http://nope");
    expect(kept).toHaveAttribute("aria-invalid", "true");
    expect(alert).not.toContainElement(kept);
  });

  it("the browser build can't pair: it says so in words, and offers no Use this PC", async () => {
    const f = fakeNative({ canUseLocal: false, pair: vi.fn(unsupported) });
    const code = await toCode(f);
    fireEvent.change(code, { target: { value: "123456" } });
    const alert = await (await inMain()).findByRole("alert");
    expect(alert).toHaveTextContent("This app couldn't pair");
    expect(alert).toHaveTextContent("Pairing needs the Cindro app for Windows, Linux or Android.");
    expect((await inMain()).queryByText(/unsupported/)).toBeNull();
    expect((await inMain()).queryByRole("button", { name: "Use this PC" })).toBeNull();
    expect((await inMain()).getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("an unknown refusal from Core never shows its raw code", async () => {
    const f = fakeNative({ pair: vi.fn(() => Promise.reject(Object.assign(new Error("x"), { code: "rate_limited" }))) });
    const code = await toCode(f);
    fireEvent.change(code, { target: { value: "123456" } });
    const alert = await (await inMain()).findByRole("alert");
    expect(alert).toHaveTextContent("Pairing didn't finish");
    expect(alert).not.toHaveTextContent("rate_limited");
  });
});

describe("the code", () => {
  it("is six cells over one real field; typing the sixth digit pairs, and a pasted code with a space works", async () => {
    const f = fakeNative();
    const code = await toCode(f);
    expect(document.querySelectorAll("[data-code-cell]")).toHaveLength(6);
    expect(code).toHaveAttribute("inputmode", "numeric");
    expect(code).toHaveAttribute("autocomplete", "one-time-code");
    fireEvent.change(code, { target: { value: "123 456" } });
    await waitFor(() => { expect(f.pair).toHaveBeenCalledWith("cindro-core.tail1.ts.net:8796", "123456"); });
  });

  it("shows the digits in the cells and ignores what isn't a digit", async () => {
    const f = fakeNative();
    const code = await toCode(f);
    fireEvent.change(code, { target: { value: "12a" } });
    const cells = [...document.querySelectorAll("[data-code-cell]")].map((c) => c.textContent);
    expect(cells).toEqual(["1", "2", "", "", "", ""]);
  });
});

describe("one card that changes content", () => {
  it("each step's heading takes the focus, so a keyboard or screen reader keeps its place", async () => {
    const f = fakeNative({ discover: vi.fn(() => Promise.resolve({ error: "unsupported" as const })) });
    renderConnect(f.native);
    fireEvent.click(await (await inMain()).findByRole("button", { name: /Another computer/ }));
    await waitFor(() => { expect(document.activeElement).toHaveAccessibleName("Type its address"); });
    fireEvent.change((await inMain()).getByLabelText("Address"), { target: { value: "core" } });
    fireEvent.click((await inMain()).getByRole("button", { name: "Next" }));
    await waitFor(() => { expect(document.activeElement).toHaveAccessibleName("Pair with core"); });
  });

  it("Back goes back a step", async () => {
    const f = fakeNative({ discover: vi.fn(() => Promise.resolve({ error: "unsupported" as const })) });
    renderConnect(f.native);
    fireEvent.click(await (await inMain()).findByRole("button", { name: /Another computer/ }));
    await (await inMain()).findByLabelText("Address");
    fireEvent.click((await inMain()).getByRole("button", { name: "Back" }));
    expect(await (await inMain()).findByRole("button", { name: /On this PC/ })).toBeInTheDocument();
  });

  it("while it looks, it shows the tiles' outlines and says so to screen readers only", async () => {
    const f = fakeNative({ probeLocal: vi.fn(() => new Promise<boolean>(() => undefined)) });
    renderConnect(f.native);
    const status = await (await inMain()).findByRole("status", { name: "Looking for Cindro Core…" });
    expect(status).toBeInTheDocument();
    expect(document.querySelectorAll('[data-skeleton="tile"]')).toHaveLength(2);
    expect((await inMain()).queryByText("Looking for Cindro Core…", { selector: ":not([class*=srOnly])" })).toBeNull();
  });

  it("the pill doesn't offer Connect on the Connect page", async () => {
    renderConnect(fakeNative().native);
    await main();
    expect(within(screen.getByRole("status", { name: "Connection" })).queryByRole("button", { name: "Connect" })).toBeNull();
  });
});

describe("what bots may use here (the lend step)", () => {
  async function toLend(over: Partial<ConnectNative> = {}) {
    const f = fakeNative(over);
    const code = await toCode(f);
    fireEvent.change(code, { target: { value: "123456" } });
    await (await inMain()).findByRole("switch", { name: "Files" });
    return f;
  }

  it("is option cards with switches and the real screen as Ask me first or Never, each saying what it will do", async () => {
    await toLend();
    const m = await inMain();
    expect(m.queryByRole("checkbox")).toBeNull();
    expect(m.getByRole("switch", { name: "Files" })).toBeInTheDocument();
    expect(m.getByRole("switch", { name: "An isolated desktop" })).toBeInTheDocument();
    expect(m.getByRole("switch", { name: "Claude Code" })).toBeInTheDocument();
    const real = m.getByRole("radiogroup", { name: "Your real screen" });
    expect(within(real).getByRole("radio", { name: "Ask me first" })).toBeChecked();
    expect(within(real).getByRole("radio", { name: "Never" })).not.toBeChecked();
    expect(m.getAllByText(/^This will:/).length).toBeGreaterThanOrEqual(4);
    expect(m.getByText(/Connected/)).toBeInTheDocument();
    expect(m.queryByText(/in Devices/)).toBeNull();
  });

  it("the whole card is the switch's target", async () => {
    await toLend();
    const files = (await inMain()).getByRole("switch", { name: "Files" });
    const card = files.closest("[data-lend-card]");
    expect(card).not.toBeNull();
    fireEvent.click(within(card as HTMLElement).getByText(/^This will:/));
    expect(files).not.toBeChecked();
  });

  it("Never for the real screen is saved", async () => {
    const f = await toLend();
    fireEvent.click((await inMain()).getByRole("radio", { name: "Never" }));
    fireEvent.click((await inMain()).getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(f.setLend).toHaveBeenCalledWith("dev-1", { ...LEND, real: "never" }); });
  });

  it("a save that fails says nothing was saved, and stays", async () => {
    const setLend = vi.fn(() => Promise.reject(Object.assign(new Error("x"), { code: "offline" })));
    await toLend({ setLend });
    fireEvent.click((await inMain()).getByRole("button", { name: "Save" }));
    expect(await (await inMain()).findByRole("alert")).toHaveTextContent(/weren't saved/);
    expect((await inMain()).getByRole("button", { name: "Save" })).toBeEnabled();
    expect(setLend).toHaveBeenCalledTimes(1);
  });
});

describe("after pairing the app runs on the paired Core", () => {
  it("switches to the device link and lands on Today, connected", async () => {
    const f = fakeNative();
    const history = renderConnect(f.native);
    fireEvent.click(await (await inMain()).findByRole("button", { name: /Another computer/ }));
    fireEvent.click(await (await inMain()).findByRole("button", { name: /cindro-core/ }));
    fireEvent.change(await (await inMain()).findByLabelText("Pairing code"), { target: { value: "123456" } });
    fireEvent.click(await (await inMain()).findByRole("button", { name: "Save" }));
    await waitFor(() => { expect(f.remoteLink).toHaveBeenCalledTimes(1); });
    await waitFor(() => { expect(screen.getByRole("status", { name: "Connection" })).toHaveTextContent("Connected"); });
    expect(history.location.pathname).toBe("/home");
    expect(await screen.findByRole("heading", { level: 1, name: "Today" })).toBeInTheDocument();
    // Connect doesn't run again under the new link: no probe of this computer after the move.
    expect(f.probeLocal).toHaveBeenCalledTimes(1);
  });

  it("clears what it saved from another Core (a new Core), and keeps it for the same one", async () => {
    localStorage.setItem("cindro.query", JSON.stringify({ v: 1, savedAt: Date.now(), state: { queries: [], mutations: [] } }));
    const f = fakeNative();
    // On the instance: happy-dom's localStorage keeps the method it first handed out, so a spy on
    // Storage.prototype misses calls once an earlier test has cleared a key.
    const clear = vi.spyOn(localStorage, "removeItem");
    const code = await toCode(f);
    fireEvent.change(code, { target: { value: "123456" } });
    fireEvent.click(await (await inMain()).findByRole("button", { name: "Save" }));
    await waitFor(() => { expect(f.remoteLink).toHaveBeenCalled(); });
    // Cleared before the new Core's services start, so nothing of the old Core is restored.
    expect(clear).toHaveBeenCalledWith("cindro.query");
    // And the device link's outbox and resume cursor, which belong to the old Core.
    expect(clear).toHaveBeenCalledWith("cindro.outbox.device");
    clear.mockRestore();
  });

  it("keeps the saved cache when it re-paired with the same Core", async () => {
    // Fresh, or the restore itself drops it as too old (PERSIST_MAX_AGE_MS).
    const saved = JSON.stringify({ v: 1, savedAt: Date.now(), state: { queries: [], mutations: [] } });
    localStorage.setItem("cindro.query", saved);
    const f = fakeNative({ pair: vi.fn(() => Promise.resolve({ ...PAIRED, sameCore: true })) });
    // On the instance: happy-dom's localStorage keeps the method it first handed out, so a spy on
    // Storage.prototype misses calls once an earlier test has cleared a key.
    const clear = vi.spyOn(localStorage, "removeItem");
    const code = await toCode(f);
    fireEvent.change(code, { target: { value: "123456" } });
    fireEvent.click(await (await inMain()).findByRole("button", { name: "Save" }));
    await waitFor(() => { expect(f.remoteLink).toHaveBeenCalled(); });
    expect(clear).not.toHaveBeenCalledWith("cindro.query");
    clear.mockRestore();
  });

  it("Use this PC forgets the paired server and goes back to this computer's Core", async () => {
    const f = fakeNative({ probeLocal: vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true) });
    const link = new FakeLink(core(), { outbox: memoryStore() });
    const history = renderConnect(f.native, "/connect?why=identity", link);
    fireEvent.click(await (await inMain()).findByRole("button", { name: "Use this PC" }));
    await waitFor(() => { expect(f.forget).toHaveBeenCalledTimes(1); });
    await waitFor(() => { expect(f.localLink).toHaveBeenCalledTimes(1); });
    await waitFor(() => { expect(history.location.pathname).toBe("/home"); });
  });
});

describe("opened from the pill", () => {
  it("a changed identity opens on the block, naming the saved server", async () => {
    const f = fakeNative({ saved: vi.fn(() => Promise.resolve({ host: "cindro-core:8796", deviceId: "dev-1" })) });
    renderConnect(f.native, "/connect?why=identity");
    expect(await (await inMain()).findByText("This isn't the cindro-core you paired with")).toBeInTheDocument();
    expect((await inMain()).queryByRole("button", { name: "Back to Today" })).toBeNull();
    expect(f.probeLocal).not.toHaveBeenCalled();
  });

  it("Pair again asks for a new code for the saved server", async () => {
    const f = fakeNative({ saved: vi.fn(() => Promise.resolve({ host: "cindro-core:8796", deviceId: "dev-1" })) });
    renderConnect(f.native, "/connect?why=pair");
    expect(await (await inMain()).findByRole("heading", { name: "Pair with cindro-core" })).toBeInTheDocument();
  });

  it("the pill sends a blocked link's reason along", async () => {
    class Blockable extends FakeLink {
      override get blockedReason() { return "fp_mismatch"; }
      block() { this.setState("blocked"); }
    }
    const link = new Blockable(core(), { outbox: memoryStore() });
    const f = fakeNative();
    const history = createMemoryHistory({ initialEntries: ["/home"] });
    render(<App link={link} history={history} connectNative={f.native} />);
    act(() => { link.block(); });
    const pill = await screen.findByRole("status", { name: "Connection" });
    fireEvent.click(await within(pill).findByRole("button", { name: "Pair again" }));
    await waitFor(() => { expect(history.location.pathname).toBe("/connect"); });
    expect(history.location.search).toContain("why=identity");
  });
});
