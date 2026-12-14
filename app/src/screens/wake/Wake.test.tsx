/**
 * S01 Wake (BRIEF §6.1, MOTION §3.1, FEATURES P.boot-sequence). The lines come from Core's real
 * `status.get{boot:true}`; any key, click or tap skips; reduced motion is one 300 ms fade with no
 * particles; `ui.prefs.boot:false` turns it off.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../app";
import { ms } from "../../design/motion";
import { FakeCore, FakeLink } from "../../protocol/link/FakeLink";
import { memoryStore } from "../../protocol/outbox";
import { wakeBeats, WAKE_MAX_MS } from "./timeline";
import { Wake } from "./Wake";

const BOOT = {
  version: "1.0.0",
  boot: {
    bots_awake: 3,
    devices: [
      { name: "laptop", kind: "laptop", online: true },
      { name: "phone", kind: "phone", online: true },
    ],
    needs_you: 1,
    executive: { name: "Cindro", face: { body: "blob", colour: "#E07A5F", state: "idle" } },
  },
};

function core(opts: { boot?: boolean } = {}) {
  const c = new FakeCore();
  c.handle("ping", () => ({ pong: true }));
  c.handle("status.get", (p) => (p.boot ? BOOT : { version: "1.0.0" }));
  c.handle("ui.prefs.get", () => ({ boot: opts.boot ?? true, theme: "dark", rev: 1 }));
  c.handle("session.subscribe", (p) => ({ subscribed: p.session_ids }));
  c.handle("events.since", () => ({ events: [], has_more: false, last_gseq: 0 }));
  c.handle("bots.list", () => ({ bots: [] }));
  c.handle("jobs.list", () => ({ jobs: [] }));
  c.handle("approval.pending", () => ({ approvals: [] }));
  c.handle("question.list", () => ({ questions: [] }));
  c.handle("phone.calls.list", () => ({ live: [] }));
  return c;
}

const linesAt = () => (wakeBeats(false).find((b) => b.beat === "lines")?.at ?? 0) + 1;

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  vi.useRealTimers();
  delete document.documentElement.dataset.motion;
});

async function advance(t: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(t); });
}

describe("Wake", () => {
  it("shows Core's boot lines once the lines beat plays, then finishes once", async () => {
    const c = core();
    const link = new FakeLink(c, { outbox: memoryStore() });
    await link.connect();
    const done = vi.fn();
    render(<Wake link={link} onDone={done} />);
    expect(c.seen("status.get")).toEqual([{ boot: true }]);
    await advance(linesAt());
    expect(screen.getByText("3 bots awake")).toBeInTheDocument();
    expect(screen.getByText("2 devices online")).toBeInTheDocument();
    expect(screen.getByText("1 thing needs you")).toBeInTheDocument();
    expect(done).not.toHaveBeenCalled();
    await advance(WAKE_MAX_MS);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("names the bot and draws its face", async () => {
    const link = new FakeLink(core(), { outbox: memoryStore() });
    await link.connect();
    render(<Wake link={link} onDone={() => undefined} />);
    await advance(linesAt());
    expect(screen.getByRole("img", { name: /Cindro/ })).toBeInTheDocument();
    expect(screen.getByText("Cindro", { selector: "[data-wake-name]" })).toBeInTheDocument();
  });

  it("shows no lines when Core can't say (no link), and still finishes", async () => {
    const done = vi.fn();
    render(<Wake link={null} onDone={done} />);
    await advance(linesAt());
    expect(screen.queryByText(/awake|online|needs you/)).toBeNull();
    await advance(WAKE_MAX_MS);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a key", (el: HTMLElement) => fireEvent.keyDown(el, { key: "a" })],
    ["a click", (el: HTMLElement) => fireEvent.pointerDown(el)],
  ])("skips to the end on %s", async (_, skip) => {
    const done = vi.fn();
    render(<Wake link={null} onDone={done} />);
    await advance(100);
    skip(screen.getByTestId("wake"));
    expect(done).toHaveBeenCalledTimes(1);
    await advance(WAKE_MAX_MS);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("is a 300 ms fade with no particles under reduced motion", async () => {
    document.documentElement.dataset.motion = "reduced";
    const done = vi.fn();
    render(<Wake link={null} onDone={done} />);
    expect(screen.getByTestId("wake")).toHaveAttribute("data-beat", "fade");
    expect(screen.queryByTestId("wake-particles")).toBeNull();
    await advance(ms("wakeFade") - 1);
    expect(done).not.toHaveBeenCalled();
    await advance(2);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("draws the particles on one canvas while the burst plays", async () => {
    render(<Wake link={null} onDone={() => undefined} />);
    expect(screen.queryByTestId("wake-particles")).toBeNull();
    await advance(linesAt());
    expect(screen.getAllByTestId("wake-particles")).toHaveLength(1);
  });
});

describe("the app's wake gate", () => {
  function renderApp(c: FakeCore) {
    const link = new FakeLink(c, { outbox: memoryStore() });
    const history = createMemoryHistory({ initialEntries: ["/home"] });
    render(<App link={link} history={history} wake />);
    return link;
  }

  it("plays the wake before the frame, then shows the frame", async () => {
    renderApp(core());
    await advance(0);
    expect(screen.getByTestId("wake")).toBeInTheDocument();
    expect(screen.queryByRole("main")).toBeNull();
    await advance(WAKE_MAX_MS + 100);
    expect(screen.queryByTestId("wake")).toBeNull();
    expect(screen.getByRole("main")).toBeInTheDocument();
  });

  it("goes straight to the frame when ui.prefs.boot is off", async () => {
    renderApp(core({ boot: false }));
    await advance(50);
    expect(screen.queryByTestId("wake")).toBeNull();
    expect(screen.getByRole("main")).toBeInTheDocument();
  });

  it("is not shown at all without the wake prop (tests, deep links)", () => {
    const link = new FakeLink(core(), { outbox: memoryStore() });
    render(<App link={link} history={createMemoryHistory({ initialEntries: ["/home"] })} />);
    expect(screen.queryByTestId("wake")).toBeNull();
  });
});
