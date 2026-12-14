/**
 * F08: the shared clock (ARCHITECTURE 5.1): one rAF loop while visible, a 1 s interval while
 * hidden, nothing at all with no subscribers. Components never call setInterval themselves.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { browserClock, createClock, createMinuteClock, HIDDEN_TICK_MS, MINUTE_MS } from "./clock";

function fakes() {
  let now = 0;
  let hidden = false;
  const frames = new Map<number, (t: number) => void>();
  const intervals = new Map<number, () => void>();
  let id = 0;
  const vis = new Set<() => void>();
  return {
    env: {
      now: () => now,
      raf: (fn: (t: number) => void) => { frames.set(++id, fn); return id; },
      caf: (h: number) => { frames.delete(h); },
      setInterval: (fn: () => void, ms: number) => { expect(ms).toBe(HIDDEN_TICK_MS); intervals.set(++id, fn); return id; },
      clearInterval: (h: number) => { intervals.delete(h); },
      hidden: () => hidden,
      onVisibility: (fn: () => void) => { vis.add(fn); return () => { vis.delete(fn); }; },
    },
    frame(ms = 16) { now += ms; const fns = [...frames.values()]; frames.clear(); for (const f of fns) f(now); },
    tickHidden(ms = 1000) { now += ms; for (const f of [...intervals.values()]) f(); },
    hide(h: boolean) { hidden = h; for (const f of [...vis]) f(); },
    frames: () => frames.size,
    intervals: () => intervals.size,
    visListeners: () => vis.size,
  };
}

describe("shared clock", () => {
  it("runs one animation frame loop however many subscribe", () => {
    const f = fakes();
    const clock = createClock(f.env);
    const a: number[] = [];
    const b: number[] = [];
    clock.subscribe((t) => a.push(t));
    clock.subscribe((t) => b.push(t));
    expect(f.frames()).toBe(1);
    f.frame();
    f.frame();
    expect(a).toEqual([16, 32]);
    expect(b).toEqual([16, 32]);
    expect(f.frames()).toBe(1);
  });

  it("switches to a 1 s interval while hidden and back to frames when visible", () => {
    const f = fakes();
    const clock = createClock(f.env);
    const seen: number[] = [];
    clock.subscribe((t) => seen.push(t));
    f.hide(true);
    expect(f.frames()).toBe(0);
    expect(f.intervals()).toBe(1);
    f.tickHidden();
    expect(seen).toEqual([1000]);
    f.hide(false);
    expect(f.intervals()).toBe(0);
    expect(f.frames()).toBe(1);
  });

  it("stops everything when the last subscriber leaves", () => {
    const f = fakes();
    const clock = createClock(f.env);
    const off = clock.subscribe(() => undefined);
    off();
    expect(f.frames()).toBe(0);
    expect(f.intervals()).toBe(0);
    expect(f.visListeners()).toBe(0);
    expect(clock.now()).toBe(0);
  });

  it("keeps one frame loop when the last subscriber leaves and a new one joins inside a tick", () => {
    const f = fakes();
    const clock = createClock(f.env);
    const seen: number[] = [];
    let swapped = false;
    const off = clock.subscribe(() => {
      if (swapped) return;
      swapped = true;
      off();
      clock.subscribe((t) => seen.push(t));
    });
    f.frame();
    expect(f.frames()).toBe(1);
    f.frame();
    f.frame();
    expect(f.frames()).toBe(1);
    expect(seen).toEqual([32, 48]);
  });

  it("does not call a subscriber removed earlier in the same tick", () => {
    const f = fakes();
    const clock = createClock(f.env);
    const seen: string[] = [];
    let offB: () => void = () => undefined;
    clock.subscribe(() => { seen.push("a"); offB(); });
    offB = clock.subscribe(() => seen.push("b"));
    f.frame();
    expect(seen).toEqual(["a"]);
  });

  it("a subscriber that throws does not stop the others", () => {
    const f = fakes();
    const clock = createClock(f.env);
    const seen: number[] = [];
    clock.subscribe(() => { throw new Error("bad"); });
    clock.subscribe((t) => seen.push(t));
    f.frame();
    expect(seen).toEqual([16]);
  });
});

describe("browserClock", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  // The store stamps receipt times with Date.now() (createAppStore), so the clock that the
  // selectors compare them with must be the same source.
  it("reads Date.now(), the same source as the store's receipt times", () => {
    vi.spyOn(Date, "now").mockReturnValue(1_234_567);
    expect(browserClock().now()).toBe(1_234_567);
  });
});

/**
 * S02 review (code 2): Home's countdowns and the rail change once a minute, so they get a
 * minute clock: one timer to the next wall-clock minute, never an animation frame.
 */
function minuteFakes(start = 0) {
  let now = start;
  let id = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const vis = new Set<() => void>();
  let rafs = 0;
  return {
    env: {
      now: () => now,
      raf: () => { rafs++; return ++id; },
      caf: () => undefined,
      setTimeout: (fn: () => void, ms: number) => { timers.set(++id, { at: now + ms, fn }); return id; },
      clearTimeout: (h: number) => { timers.delete(h); },
      onVisibility: (fn: () => void) => { vis.add(fn); return () => { vis.delete(fn); }; },
    },
    advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].fn();
      }
      now = end;
    },
    show() { for (const f of [...vis]) f(); },
    timers: () => [...timers.values()].map((t) => t.at),
    rafs: () => rafs,
    visListeners: () => vis.size,
  };
}

describe("minute clock", () => {
  it("arms one timer for the next wall-clock minute and never asks for animation frames", () => {
    const f = minuteFakes(25_000);
    const clock = createMinuteClock(f.env);
    clock.subscribe(() => undefined);
    clock.subscribe(() => undefined);
    expect(f.timers()).toEqual([MINUTE_MS]);
    f.advance(10 * MINUTE_MS);
    expect(f.rafs()).toBe(0);
  });

  it("ticks once each minute, on the minute", () => {
    const f = minuteFakes(25_000);
    const clock = createMinuteClock(f.env);
    const seen: number[] = [];
    clock.subscribe((t) => seen.push(t));
    f.advance(2 * MINUTE_MS);
    expect(seen).toEqual([MINUTE_MS, 2 * MINUTE_MS]);
    expect(f.timers()).toEqual([3 * MINUTE_MS]);
  });

  it("catches up when the window comes back (a hidden window's timers lag)", () => {
    const f = minuteFakes(0);
    const clock = createMinuteClock(f.env);
    const seen: number[] = [];
    clock.subscribe((t) => seen.push(t));
    f.show();
    expect(seen).toEqual([0]);
    expect(f.timers()).toEqual([MINUTE_MS]);
  });

  it("stops its timer and its visibility listener when the last subscriber leaves", () => {
    const f = minuteFakes(0);
    const clock = createMinuteClock(f.env);
    const off = clock.subscribe(() => undefined);
    off();
    expect(f.timers()).toEqual([]);
    expect(f.visListeners()).toBe(0);
  });
});
