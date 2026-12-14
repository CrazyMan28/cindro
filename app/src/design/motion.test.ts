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
    // S10: Ask's remote searches wait 120 ms after the last keystroke;
    // P09: Set up calling reads its checklist again every 5 s for up to a minute (Core sends no setup event);
    // F12 (§4.5): a portal canvas nobody claims or holds is freed after 5 s;
    // L01: the viewing lease is renewed every 15 s, a phone reads who holds the controls every 5 s,
    // input is gathered for 50 ms, a 500 ms touch is a right click, a waking computer is tried again after 2 s;
    // L02: the bot's browser page is read every 2 s and its tabs every 10 s while shown, and what you told a
    // coding agent is said to have maybe not arrived after 15 s.
    expect(timing).toEqual({ debounce: 250, searchWait: 120, nativePush: 1000, clockHidden: 1000, stillWorking: 30000, prefetchHover: 120, agentsPoll: 5000, setupPoll: 5000, setupWatch: 60000, canvasFree: 5000, leaseRenew: 15000, takeoverPoll: 5000, inputFlush: 50, longPress: 500, wakeRetry: 2000, browserPoll: 2000, browserTabsPoll: 10000, sentCheck: 15000 });
  });

  it("wait(name) gives the delay in ms, for setTimeout", () => {
    expect(typeof wait).toBe("function");
    expect(wait("debounce")).toBe(250);
    expect(wait("stillWorking")).toBe(30000);
  });
});
