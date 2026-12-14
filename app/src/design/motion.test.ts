import { describe, expect, it } from "vitest";
import { durations, motion, ms, reduced, seconds, springs, stagger, wait } from "./motion";
import { tokens } from "./tokens";

describe("motion (MOTION.md §2: one set of values, everywhere)", () => {
  it("maps the token springs to Motion spring transitions", () => {
    expect(springs.card).toEqual({ type: "spring", stiffness: 420, damping: 34, mass: 1 });
    expect(springs.big).toEqual({ type: "spring", stiffness: 260, damping: 30, mass: 1 });
    expect(springs.land).toEqual({ type: "spring", stiffness: 300, damping: 22, mass: 1 });
  });

  it("names every move by MOTION.md: tap, card, big, land, fade", () => {
    expect(motion.tap).toEqual({ duration: 0.12, ease: tokens.motion.out });
    expect(motion.fade).toEqual({ duration: 0.12, ease: tokens.motion.ease });
    expect(motion.card).toEqual(springs.card);
    expect(motion.big).toEqual(springs.big);
    expect(motion.land).toEqual(springs.land);
  });

  it("exits fade only, in 150 ms on soft (DESIGN §7.3); the needs-you glow settles out in 400 ms", () => {
    expect(motion.exit).toEqual({ duration: 0.15, ease: tokens.motion.soft });
    expect(motion.settle).toEqual({ duration: 0.4, ease: tokens.motion.soft });
  });

  it("staggers 40 ms per item, at most 8 items, then all at once", () => {
    expect(stagger(0)).toBe(0);
    expect(stagger(1)).toBeCloseTo(0.04);
    expect(stagger(7)).toBeCloseTo(0.28);
    // Items 9 onwards arrive with the 8th: 8 distinct delays, never 9.
    expect(stagger(8)).toBeCloseTo(0.28);
    expect(stagger(30)).toBeCloseTo(0.28);
    expect(new Set(Array.from({ length: 40 }, (_, i) => stagger(i))).size).toBe(tokens.motion.staggerMax);
  });

  it("turns every move into a fade under reduced motion", () => {
    for (const k of ["tap", "card", "big", "land", "fade"] as const) expect(reduced(motion[k], true)).toEqual(motion.fade);
    expect(reduced(motion.card, false)).toEqual(motion.card);
    // The caller must say whether reduced motion is on; there is no silent default.
    // @ts-expect-error prefersReduced is required
    expect(() => reduced(motion.card)).not.toThrow();
  });

  it("reads every duration from the tokens", () => {
    expect(durations.skeletonDelay).toBe(tokens.motion.skeletonDelay);
    expect(durations.hold).toBe(600);
    expect(ms("card")).toBe(220);
    expect(seconds("big")).toBeCloseTo(0.42);
  });

  it("has a one-second tick for countdown rings and a swell scale for a pick (S11)", () => {
    expect(durations.tick).toBe(1000);
    expect((tokens.motion as Record<string, unknown>).swell).toBe(1.08);
  });

  it("has exactly the durations named in tokens.json, nothing more (counts and scales are not durations)", () => {
    expect(Object.keys(durations).sort()).toEqual([...tokens.durations].sort());
    expect(durations.stagger).toBe(40);
    expect(ms("stagger")).toBe(40);
    for (const k of ["staggerMax", "pressScale", "approveSquish", "hoverLift", "nudge"]) expect(durations).not.toHaveProperty(k);
    // @ts-expect-error staggerMax is a count, not a duration
    expect(ms("staggerMax")).toBeUndefined();
  });
});

describe("timing (non-motion timers: debounces, pushes, the hidden clock)", () => {
  it("has its own token family in app/design/tokens.json, apart from motion", () => {
    const timing = (tokens as unknown as { timing?: Record<string, number> }).timing;
    // ARCHITECTURE §5.1: the debounced native push (1 s), the hidden-window clock (1 s), "Still working" after 30 s;
    // DESIGN §6.4: prefetch after a 120 ms hover; the subagent list re-read every 5 s while shown (S03);
    // on touch, a pinned face drags only after a 350 ms long-press, so a swipe scrolls the row (S03).
    // S02: schedules refetch every 5 min and settle 5 s after a change. S01: the start waits at most 1.5 s for the look prefs, the top bar pings every 10 s, and
    // Connect gives this computer's Core 4 s to answer before it says none is here.
    // A saved file's download URL kept a minute, so the download starts before it goes (S04; S08's one save helper, for the chat and the panel's Files).
    // S05: Stop asks again if no final comes within 10 s.
    // S07: a job the call named is read with jobs.get only 2 s after Core could have announced it.
    // S10: Ask's remote searches wait 120 ms after the last keystroke.
    // P04: a held change re-asks Core what still waits every 30 s (Core sends nothing when an OK runs out).
    expect(timing).toEqual({
      debounce: 250,
      searchWait: 120,
      nativePush: 1000,
      clockHidden: 1000,
      stillWorking: 30000,
      prefetchHover: 120,
      agentsPoll: 5000,
      downloadRevoke: 60000,
      dragPress: 350,
      schedulesRefetch: 300000,
      scheduleSettle: 5000,
      prefsWait: 1500,
      ping: 10000,
      localProbe: 4000,
      stopWait: 10000,
      jobLookup: 2000,
      approvalRecheck: 30000,
    });
  });

  it("wait(name) gives the delay in ms, for setTimeout", () => {
    expect(typeof wait).toBe("function");
    expect(wait("debounce")).toBe(250);
    expect(wait("stillWorking")).toBe(30000);
  });
});
