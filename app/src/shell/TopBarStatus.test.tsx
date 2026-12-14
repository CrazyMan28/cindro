/**
 * S01: the top bar's status beside the ConnectionPill (FEATURES A.modes, C.heartbeat-liveness,
 * N.remote-presence-heartbeat, P.devices-lending): device dots, the latency label and the mode
 * chip with its countdown and popover. Everything comes from Core; nothing is invented.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { App } from "../app";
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

function renderApp(c: FakeCore) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1280 });
  window.dispatchEvent(new Event("resize"));
  const link = new FakeLink(c, { outbox: memoryStore() });
  render(<App link={link} history={createMemoryHistory({ initialEntries: ["/home"] })} />);
  return link;
}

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
