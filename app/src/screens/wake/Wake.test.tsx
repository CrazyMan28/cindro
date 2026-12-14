/**
 * S01 Wake (BRIEF §6.1, MOTION §3.1, FEATURES P.boot-sequence). The lines come from Core's real
 * `status.get{boot:true}`; any key, click or tap skips; reduced motion is one 300 ms fade with no
 * particles; `ui.prefs.boot:false` turns it off.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { dehydrate, QueryClient } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../app";
import { ms, wait } from "../../design/motion";
import * as faceCss from "../../face/face.css";
import { FakeCore, FakeLink } from "../../protocol/link/FakeLink";
import { memoryStore } from "../../protocol/outbox";
import { qk } from "../../query/keys";
import { localPersistStore } from "../../query/persist";
import { hintAt, wakeBeats, WAKE_MAX_MS } from "./timeline";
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

// ── The review fixes (S01 rework) ─────────────────────────────────────────────

const at = (beat: string) => wakeBeats(false).find((b) => b.beat === beat)?.at ?? 0;

describe("Wake: what it says and how it skips", () => {
  it("is a labelled region whose lines are announced politely", async () => {
    const link = new FakeLink(core(), { outbox: memoryStore() });
    await link.connect();
    render(<Wake link={link} onDone={() => undefined} />);
    const region = screen.getByRole("region", { name: "Cindro is waking up" });
    await advance(linesAt());
    expect(within(region).getByRole("status")).toHaveTextContent("3 bots awake");
  });

  it("shows the skip hint only once the face has swelled, and takes it away on the glide", async () => {
    render(<Wake link={null} onDone={() => undefined} />);
    const hint = screen.getByTestId("wake-hint");
    expect(hint).toHaveAttribute("data-shown", "false");
    await advance(hintAt(wakeBeats(false)) + 1);
    expect(hint).toHaveAttribute("data-shown", "true");
    expect(hint).toHaveTextContent("Press any key to skip");
    await advance(at("glide") - hintAt(wakeBeats(false)));
    expect(hint).toHaveAttribute("data-shown", "false");
  });

  it("says Tap to skip on a touch screen", () => {
    const mm = vi.spyOn(window, "matchMedia").mockImplementation((q: string) => ({
      matches: q.includes("coarse"),
      media: q,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }) as unknown as MediaQueryList);
    render(<Wake link={null} onDone={() => undefined} />);
    expect(screen.getByTestId("wake-hint")).toHaveTextContent("Tap to skip");
    mm.mockRestore();
  });

  it("keeps the face still in the waking state: no sleep Zs, no ground shadow", async () => {
    render(<Wake link={null} onDone={() => undefined} />);
    await advance(at("swell") + 1);
    const svg = screen.getByTestId("wake").querySelector("svg");
    expect(svg).not.toBeNull();
    expect(svg?.querySelector("[data-decor]")).toBeNull();
    expect(svg?.querySelector(`.${faceCss.shadow}`)).toBeNull();
  });

  it("keeps the face and the particles when Core's boot reply lands mid-burst", async () => {
    const c = core();
    c.handle("status.get", () => c.defer());
    const link = new FakeLink(c, { outbox: memoryStore() });
    await link.connect();
    const ctx = vi.fn(() => null);
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(ctx as never);
    render(<Wake link={link} onDone={() => undefined} />);
    await advance(at("burst") + 50);
    const body = () => screen.getByTestId("wake").querySelector('[data-part="body"] [fill]')?.getAttribute("fill");
    const before = body();
    const canvas = screen.getByTestId("wake-particles");
    expect(ctx).toHaveBeenCalledTimes(1);
    await act(async () => {
      c.settle("status.get", { version: "1", boot: { ...BOOT.boot, executive: { name: "Nova", face: { body: "pebble", colour: "#6E8BD9" } } } });
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(body()).toBe(before);
    expect(screen.getByTestId("wake-particles")).toBe(canvas);
    expect(ctx).toHaveBeenCalledTimes(1);
    getContext.mockRestore();
  });

  it("holds the reduced-motion wake so Core's lines can be read", async () => {
    document.documentElement.dataset.motion = "reduced";
    const link = new FakeLink(core(), { outbox: memoryStore() });
    await link.connect();
    const done = vi.fn();
    render(<Wake link={link} onDone={done} />);
    await advance(ms("wakeFade") + 10);
    expect(screen.getByText("3 bots awake")).toBeInTheDocument();
    expect(done).not.toHaveBeenCalled();
    await advance(ms("wakeReducedRead"));
    expect(done).toHaveBeenCalledTimes(1);
  });
});

describe("the wake hands over to the frame", () => {
  function renderApp(c: FakeCore | null, path = "/home") {
    const link = c ? new FakeLink(c, { outbox: memoryStore() }) : null;
    const history = createMemoryHistory({ initialEntries: [path] });
    render(<App link={link} history={history} wake />);
    return history;
  }

  it("mounts the frame under the wake as the glide starts, and flies the face onto the top bar's face", async () => {
    renderApp(core());
    await advance(at("glide") - 10);
    expect(screen.queryByRole("main")).toBeNull();
    await advance(20);
    // Both at once: the wake's backdrop fades while the frame is already there under it.
    expect(screen.getByTestId("wake")).toBeInTheDocument();
    expect(screen.getByRole("main")).toBeInTheDocument();
    const target = document.querySelector("[data-wake-target]");
    expect(target).not.toBeNull();
    expect(target).toHaveAttribute("data-landing", "true");
    expect(screen.getByTestId("wake-face")).toHaveAttribute("data-flight", "to-target");
    await advance(WAKE_MAX_MS);
    expect(screen.queryByTestId("wake")).toBeNull();
    expect(document.querySelector("[data-wake-target]")).toHaveAttribute("data-landing", "false");
  });

  it("ends on Connect when no Cindro Core answers, with the last line in amber", async () => {
    const history = renderApp(null);
    await advance(linesAt());
    const amber = screen.getByText("No Cindro Core on this computer yet");
    expect(amber).toHaveAttribute("data-tone", "amber");
    await advance(WAKE_MAX_MS);
    expect(history.location.pathname).toBe("/connect");
  });

  it("with no link at all, Connect is the page under the wake from the start: nothing swaps under it as it plays", () => {
    const history = renderApp(null);
    expect(history.location.pathname).toBe("/connect");
  });

  it("stays on its page when Core answered", async () => {
    const history = renderApp(core());
    await advance(WAKE_MAX_MS + 100);
    expect(history.location.pathname).toBe("/home");
  });

  it("swallows the tap that skipped it, so it never lands on the app underneath", async () => {
    const history = renderApp(core());
    await advance(200);
    fireEvent.pointerDown(screen.getByTestId("wake"));
    await advance(0);
    // getBy, not findBy: RTL's async wrapper waits on a setTimeout that fake timers never run.
    const face = screen.getByRole("button", { name: "Cindro" });
    fireEvent.click(face);
    expect(history.location.search).not.toContain("sheet");
    // The next, real click works.
    fireEvent.click(face);
    await advance(0);
    expect(history.location.search).toContain("sheet");
  });

  it("waits for the look prefs at most prefsWait from the start, however the link moves", async () => {
    const c = core();
    c.handle("ui.prefs.get", () => c.defer());
    renderApp(c);
    await advance(wait("prefsWait") - 600);
    expect(screen.queryByTestId("wake")).toBeNull();
    act(() => { c.drop(); });
    await advance(600);
    expect(screen.getByTestId("wake")).toBeInTheDocument();
  });

  it("reads the saved prefs at once: boot off shows the frame with no black wait", async () => {
    const q = new QueryClient();
    q.setQueryData(qk.prefs(), { boot: false, theme: "dark", rev: 3 });
    const store = localPersistStore();
    store.save(JSON.stringify({ v: 1, savedAt: Date.now(), state: dehydrate(q) }));
    const c = core();
    c.handle("ui.prefs.get", () => c.defer());
    renderApp(c);
    await advance(0);
    expect(screen.queryByTestId("wake")).toBeNull();
    expect(screen.queryByTestId("wake-pending")).toBeNull();
    expect(screen.getByRole("main")).toBeInTheDocument();
    store.clear();
  });
});
