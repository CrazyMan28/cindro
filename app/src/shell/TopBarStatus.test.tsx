/**
 * S01: the top bar's status beside the ConnectionPill (FEATURES A.modes, C.heartbeat-liveness,
 * N.remote-presence-heartbeat, P.devices-lending): device dots, the latency label and the mode
 * chip with its countdown and popover. Everything comes from Core; nothing is invented.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../app";
import { wait } from "../design/motion";
import { FakeCore, FakeLink } from "../protocol/link/FakeLink";
import { memoryStore } from "../protocol/outbox";
import { latencyText } from "./latency";

const MIN = 60_000;

function core(mode: Record<string, unknown> = { mode: "normal" }) {
  const c = new FakeCore();
  c.handle("ping", () => ({ pong: true }));
  c.handle("session.subscribe", (p) => ({ subscribed: p.session_ids }));
  c.handle("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
  c.handle("bots.list", () => ({ bots: [] }));
  c.handle("jobs.list", () => ({ jobs: [] }));
  c.handle("approval.pending", () => ({ approvals: [] }));
  c.handle("question.list", () => ({ questions: [] }));
  c.handle("phone.calls.list", () => ({ live: [] }));
  c.handle("devices.overview", () => ({
    server: { id: "server", name: "cindro-core", kind: "server", online: true },
    devices: [
      { id: "d1", name: "Work laptop", kind: "laptop", online: true, state: "online" },
      { id: "d2", name: "Pixel", kind: "phone", online: false, state: "offline" },
    ],
    machines: [],
    work_waiting: 0,
  }));
  // Like Core: get_active answers the current mode, which a change or End now replaces.
  let current = mode;
  c.handle("mode.get_active", () => current);
  c.handle("mode.clear_override", () => (current = { mode: "normal", source: "default" }));
  c.handle("test.set_mode", (p) => (current = p));
  return c;
}

function setWidth(w: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: w });
  window.dispatchEvent(new Event("resize"));
}

/** A paired device's link (Contract C): the app is a client of another computer's Core. */
class ClientLink extends FakeLink {
  override get role() {
    return "client" as const;
  }
}

function renderApp(c: FakeCore, { width = 1280, client = false }: { width?: number; client?: boolean } = {}) {
  setWidth(width);
  const link = client ? new ClientLink(c, { outbox: memoryStore() }) : new FakeLink(c, { outbox: memoryStore() });
  render(<App link={link} history={createMemoryHistory({ initialEntries: ["/home"] })} />);
  return link;
}

afterEach(() => {
  vi.useRealTimers();
  setWidth(1024);
});

const bar = () => screen.findByRole("banner");

describe("device dots", () => {
  it("shows one labelled dot per device, online or not", async () => {
    renderApp(core());
    const dots = await within(await bar()).findByRole("list", { name: "Devices" });
    const items = within(dots).getAllByRole("listitem");
    expect(items.map((i) => i.getAttribute("aria-label"))).toEqual(["Work laptop · online", "Pixel · offline"]);
    expect(items[0]).toHaveAttribute("data-online", "true");
    expect(items[1]).toHaveAttribute("data-online", "false");
  });

  it("refreshes on devices.changed", async () => {
    const c = core();
    renderApp(c);
    await within(await bar()).findByRole("list", { name: "Devices" });
    const before = c.seen("devices.overview").length;
    act(() => { c.emit("devices.changed", { device_id: "d2", state: "online" }); });
    await waitFor(() => { expect(c.seen("devices.overview").length).toBeGreaterThan(before); });
  });
});

describe("latency", () => {
  it("formats round trips plainly", () => {
    expect(latencyText(0.4)).toBe("<1 ms");
    expect(latencyText(23.4)).toBe("23 ms");
    expect(latencyText(1499.6)).toBe("1500 ms");
  });

  it("shows the measured round trip once connected", async () => {
    renderApp(core());
    expect(await within(await bar()).findByText(/^(<1|\d+) ms$/)).toBeInTheDocument();
  });
});

describe("mode chip", () => {
  it("is hidden in normal", async () => {
    const c = core();
    renderApp(c);
    await waitFor(() => { expect(c.seen("mode.get_active").length).toBeGreaterThan(0); });
    expect(within(await bar()).queryByRole("button", { name: /Mode/ })).toBeNull();
  });

  it("shows the active mode with its countdown, and End now clears the override", async () => {
    const c = core({ mode: "focus", label: "Focus", source: "manual", until: Date.now() + 42 * MIN });
    renderApp(c);
    const chip = await within(await bar()).findByRole("button", { name: /Mode: Focus · 4[12] min left/ });
    fireEvent.click(chip);
    fireEvent.click(await screen.findByRole("button", { name: "End now" }));
    await waitFor(() => { expect(c.seen("mode.clear_override")).toHaveLength(1); });
  });

  it("follows mode.changed", async () => {
    const c = core({ mode: "focus", label: "Focus", source: "manual", until: 0 });
    renderApp(c);
    const banner = await bar();
    await within(banner).findByRole("button", { name: "Mode: Focus" });
    act(() => {
      void c.dispatch("test.set_mode", { mode: "normal", source: "default" });
      c.emit("mode.changed", { mode: "normal", source: "default" });
    });
    await waitFor(() => { expect(within(banner).queryByRole("button", { name: /Mode/ })).toBeNull(); });
  });
});

// ── S01 review fixes ─────────────────────────────────────────────────────────

const pill = () => screen.findByRole("status", { name: "Connection" });

describe("device dots, grouped and honest", () => {
  it("are gone while the link is down, never a stale online", async () => {
    const c = core();
    renderApp(c);
    const banner = await bar();
    await within(banner).findByRole("list", { name: "Devices" });
    act(() => { c.drop(); });
    await waitFor(() => { expect(within(banner).queryByRole("list", { name: "Devices" })).toBeNull(); });
  });

  it("sit with a device glyph in one group, with no native tooltip", async () => {
    renderApp(core());
    const dots = await within(await bar()).findByRole("list", { name: "Devices" });
    const group = dots.closest("[data-device-group]");
    expect(group).not.toBeNull();
    expect(group?.querySelector("svg")).not.toBeNull();
    for (const item of within(dots).getAllByRole("listitem")) expect(item).not.toHaveAttribute("title");
  });

  it("name a device by its id when Core sends an empty name", async () => {
    const c = core();
    c.handle("devices.overview", () => ({ server: { name: "cindro-core" }, devices: [{ id: "d3", name: "", online: true }] }));
    renderApp(c);
    const dots = await within(await bar()).findByRole("list", { name: "Devices" });
    expect(within(dots).getByRole("listitem")).toHaveAttribute("aria-label", "d3 · online");
  });

  it("open a list of the devices that Esc closes, giving focus back", async () => {
    renderApp(core());
    const open = await within(await bar()).findByRole("button", { name: "Devices: 1 of 2 online" });
    fireEvent.click(open);
    const list = await screen.findByRole("dialog", { name: "Devices" });
    expect(list).toHaveTextContent("Work laptop · online");
    expect(list).toHaveTextContent("Pixel · offline");
    act(() => { fireEvent.keyDown(window, { key: "Escape" }); });
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Devices" })).toBeNull(); });
    expect(open).toHaveFocus();
  });
});

describe("latency, inside the pill", () => {
  it("reads Connected · N ms on this computer's Core", async () => {
    renderApp(core());
    await waitFor(async () => { expect(await pill()).toHaveTextContent(/^Connected · (<1|\d+) ms$/); });
  });

  it("names the paired Core on a client link: cindro-core · N ms", async () => {
    renderApp(core(), { client: true });
    await waitFor(async () => { expect(await pill()).toHaveTextContent(/^Connected to cindro-core · (<1|\d+) ms$/); });
    // "Connected to" is for screen readers; the pill shows the name and the round trip.
    expect(within(await pill()).getByText("cindro-core")).toBeVisible();
  });

  it("is left out on medium widths, where the bar is short of room", async () => {
    const c = core();
    renderApp(c, { width: 900 });
    await waitFor(() => { expect(c.seen("ping").length).toBeGreaterThan(0); });
    expect(await pill()).toHaveTextContent(/^Connected$/);
  });

  it("starts over after a reconnect: no reading from the last connection", async () => {
    const c = core();
    renderApp(c);
    await waitFor(async () => { expect(await pill()).toHaveTextContent(/ms$/); });
    // The next ping never answers: whatever the pill shows now is from the old connection.
    c.handle("ping", () => new Promise(() => undefined));
    act(() => { c.drop(); });
    await waitFor(async () => { expect(await pill()).toHaveTextContent(/^Connected$/); }, { timeout: 3000 });
  });

  it("pings on the ping timing, not on a timer of its own", async () => {
    vi.useFakeTimers();
    const c = core();
    renderApp(c);
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    const first = c.seen("ping").length;
    expect(first).toBeGreaterThan(0);
    await act(async () => { await vi.advanceTimersByTimeAsync(wait("ping")); });
    expect(c.seen("ping").length).toBe(first + 1);
  });
});

describe("mode chip, finished", () => {
  const focus = (over: Record<string, unknown> = {}) => ({ mode: "focus", label: "Focus", source: "manual", reason: "", until: Date.now() + 42 * MIN, ...over });

  it("carries the mode's icon", async () => {
    renderApp(core(focus()));
    const chip = await within(await bar()).findByRole("button", { name: /Mode: Focus/ });
    expect(chip.querySelector("svg")).not.toBeNull();
  });

  it("takes its short form on medium widths", async () => {
    renderApp(core(focus()), { width: 900 });
    expect(await within(await bar()).findByRole("button", { name: /Mode: Focus · 4[12]m$/ })).toBeInTheDocument();
  });

  it("shows in the phone's strip, short", async () => {
    renderApp(core(focus()), { width: 412 });
    // The router renders the frame after its first load: wait for the strip.
    const strip = await waitFor(() => {
      const el = document.querySelector('[data-region="strip"]');
      if (!(el instanceof HTMLElement)) throw new Error("no strip yet");
      return el;
    });
    expect(await within(strip).findByRole("button", { name: /Mode: Focus · 4[12]m$/ })).toBeInTheDocument();
  });

  it("opens a popover that Esc closes, giving focus back to the chip", async () => {
    renderApp(core(focus()));
    const chip = await within(await bar()).findByRole("button", { name: /Mode: Focus/ });
    fireEvent.click(chip);
    const pop = await screen.findByRole("dialog", { name: "Focus" });
    await waitFor(() => { expect(pop.contains(document.activeElement)).toBe(true); });
    act(() => { fireEvent.keyDown(window, { key: "Escape" }); });
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Focus" })).toBeNull(); });
    expect(chip).toHaveFocus();
  });

  it("closes on a click outside it", async () => {
    renderApp(core(focus()));
    fireEvent.click(await within(await bar()).findByRole("button", { name: /Mode: Focus/ }));
    await screen.findByRole("dialog", { name: "Focus" });
    fireEvent.pointerDown(screen.getByRole("main"));
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Focus" })).toBeNull(); });
  });

  it("says until when, and Core's reason", async () => {
    renderApp(core(focus({ until: Date.now() + 3 * 60 * MIN, reason: "Deep work block" })));
    fireEvent.click(await within(await bar()).findByRole("button", { name: /Mode: Focus/ }));
    const pop = await screen.findByRole("dialog", { name: "Focus" });
    expect(pop).toHaveTextContent(/Focus until /);
    expect(pop).toHaveTextContent("Deep work block");
  });

  it("offers End now only for a mode you turned on; a scheduled one says why instead", async () => {
    renderApp(core(focus({ source: "rule", reason: "From your schedule" })));
    fireEvent.click(await within(await bar()).findByRole("button", { name: /Mode: Focus/ }));
    const pop = await screen.findByRole("dialog", { name: "Focus" });
    expect(pop).toHaveTextContent("From your schedule");
    expect(within(pop).queryByRole("button", { name: "End now" })).toBeNull();
  });

  it("End now gives a 6-second Undo that puts the mode back", async () => {
    const c = core(focus({ reason: "Deep work block" }));
    c.handle("mode.set_override", (p) => ({ mode: p.mode, label: "Focus", source: "manual", until: Date.now() + Number(p.minutes) * MIN }));
    renderApp(c);
    fireEvent.click(await within(await bar()).findByRole("button", { name: /Mode: Focus/ }));
    fireEvent.click(await screen.findByRole("button", { name: "End now" }));
    await waitFor(() => { expect(c.seen("mode.clear_override")).toHaveLength(1); });
    const log = screen.getByRole("log");
    expect(await within(log).findByText("Focus ended")).toBeInTheDocument();
    fireEvent.click(within(log).getByRole("button", { name: "Undo" }));
    await waitFor(() => { expect(c.seen("mode.set_override")).toHaveLength(1); });
    const p = c.seen("mode.set_override")[0];
    expect(p).toMatchObject({ mode: "focus", reason: "Deep work block" });
    expect(Number(p?.minutes)).toBeGreaterThanOrEqual(41);
    expect(Number(p?.minutes)).toBeLessThanOrEqual(42);
  });
});

describe("the status groups", () => {
  it("puts the mode, then devices with the connection, then STOP and the face", async () => {
    renderApp(core({ mode: "focus", label: "Focus", source: "manual", until: 0 }));
    const banner = await bar();
    await within(banner).findByRole("list", { name: "Devices" });
    const groups = [...banner.querySelectorAll("[data-status-group]")].map((g) => g.getAttribute("data-status-group"));
    expect(groups).toEqual(["mode", "link", "stop"]);
  });
});
