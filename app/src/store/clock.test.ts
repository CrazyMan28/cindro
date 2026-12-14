/**
 * F08: the shared clock (ARCHITECTURE 5.1): one rAF loop while visible, a 1 s interval while
 * hidden, nothing at all with no subscribers. Components never call setInterval themselves.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { browserClock, createClock, HIDDEN_TICK_MS } from "./clock";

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
