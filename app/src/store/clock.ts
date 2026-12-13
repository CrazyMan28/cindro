/**
 * The shared clock (ARCHITECTURE 5.1): one animation-frame loop while the window is visible,
 * a 1 s interval while hidden, nothing at all with no subscribers. Elapsed timers, the
 * "Still working" line and countdowns subscribe here; components never start their own timers.
 */
export const HIDDEN_TICK_MS = 1000;

export interface ClockEnv {
  now(): number;
  raf(fn: (t: number) => void): number;
  caf(handle: number): void;
  setInterval(fn: () => void, ms: number): number;
  clearInterval(handle: number): void;
  hidden(): boolean;
  onVisibility(fn: () => void): () => void;
}

export interface Clock {
  subscribe(fn: (now: number) => void): () => void;
  now(): number;
}

export function createClock(env: ClockEnv): Clock {
  const subs = new Set<(now: number) => void>();
  let frame: number | undefined;
  let interval: number | undefined;
  let offVisibility: (() => void) | undefined;

  const tick = () => {
    const t = env.now();
    for (const fn of [...subs]) {
      // Removed earlier in this same tick: not a subscriber any more.
      if (!subs.has(fn)) continue;
      try {
        fn(t);
      } catch (err) {
        // One bad subscriber must not stop every timer on screen.
        console.error("clock subscriber failed", err);
      }
    }
  };
  // Bumped whenever the timers stop or restart. A frame continues its loop only if nothing
  // restarted the timers during its tick (a subscriber left and a new one joined, which already
  // started a loop, or the visibility changed); otherwise two loops would run.
  let generation = 0;
  const loop = () => {
    const mine = generation;
    frame = env.raf(() => {
      frame = undefined;
      tick();
      if (mine === generation && subs.size > 0 && !env.hidden()) loop();
    });
  };
  const stopTimers = () => {
    generation++;
    if (frame !== undefined) env.caf(frame);
    if (interval !== undefined) env.clearInterval(interval);
    frame = undefined;
    interval = undefined;
  };
  const start = () => {
    stopTimers();
    if (env.hidden()) interval = env.setInterval(tick, HIDDEN_TICK_MS);
    else loop();
  };

  return {
    now: () => env.now(),
    subscribe(fn) {
      subs.add(fn);
      if (subs.size === 1) {
        offVisibility = env.onVisibility(start);
        start();
      }
      return () => {
        if (!subs.delete(fn) || subs.size > 0) return;
        stopTimers();
        offVisibility?.();
        offVisibility = undefined;
      };
    },
  };
}

/** The browser's clock. Wall-clock ms: the same source as the store's receipt times. */
export function browserClock(): Clock {
  return createClock({
    now: () => Date.now(),
    raf: (fn) => requestAnimationFrame(fn),
    caf: (h) => { cancelAnimationFrame(h); },
    setInterval: (fn, ms) => window.setInterval(fn, ms),
    clearInterval: (h) => { window.clearInterval(h); },
    hidden: () => document.visibilityState === "hidden",
    onVisibility: (fn) => {
      document.addEventListener("visibilitychange", fn);
      return () => { document.removeEventListener("visibilitychange", fn); };
    },
  });
}

let shared: Clock | undefined;

/** The one clock the app's timers subscribe to (created on first use). */
export const sharedClock = (): Clock => (shared ??= browserClock());
