import { describe, expect, it } from "vitest";
import { blinkPlan, glancePlan, nextTrick, personality, tapTrick, TRICK_STATES } from "./personality";
import { faceSpec } from "./spec";

/** A fixed sequence of "random" numbers, so picks are predictable. */
const seq = (...xs: number[]) => {
  let i = 0;
  return () => xs[i++ % xs.length] ?? 0;
};

describe("personality", () => {
  it("reads tempo, tricks and label from the spec", () => {
    expect(personality("zippy")).toEqual({ id: "zippy", ...faceSpec.personalities.zippy });
  });

  it("falls back to curious (tempo 1) for an unknown personality", () => {
    expect(personality("grumpy").id).toBe("curious");
    expect(personality(undefined).tempo).toBe(1);
  });
});

describe("nextTrick", () => {
  it("waits within trickMs scaled by tempo, then plays one of the personality's tricks", () => {
    const calm = personality("calm");
    const [lo, hi] = faceSpec.timers.trickMs;
    expect(nextTrick(calm, seq(0, 0))).toEqual({ inMs: lo * calm.tempo, trick: calm.tricks[0] });
    const last = nextTrick(calm, seq(0.999999, 0.999999));
    expect(last.inMs).toBeCloseTo(hi * calm.tempo, 0);
    expect(last.trick).toBe(calm.tricks[calm.tricks.length - 1]);
  });

  it("only these states play idle tricks", () => {
    expect(TRICK_STATES).toEqual(faceSpec.timers.trickStates);
  });
});

describe("tapTrick", () => {
  it("picks from tapTricks", () => {
    expect(tapTrick(seq(0))).toBe(faceSpec.tapTricks[0]);
    expect(tapTrick(seq(0.999999))).toBe(faceSpec.tapTricks[faceSpec.tapTricks.length - 1]);
  });
});

describe("blinkPlan", () => {
  it("waits within blinkMs scaled by tempo and sometimes blinks twice", () => {
    const t = personality("shy");
    const [lo] = faceSpec.timers.blinkMs;
    expect(blinkPlan(t, seq(0, 0.5))).toEqual({ inMs: lo * t.tempo, double: false });
    expect(blinkPlan(t, seq(0, faceSpec.timers.doubleBlinkChance - 0.01)).double).toBe(true);
  });
});

describe("glancePlan", () => {
  it("waits within glanceMs scaled by tempo and looks anywhere within glanceRange", () => {
    const t = personality("zippy");
    const [lo, hi] = faceSpec.timers.glanceMs;
    const [rx, ry] = faceSpec.timers.glanceRange;
    expect(glancePlan(t, seq(0, 0, 0.5))).toEqual({ inMs: lo * t.tempo, x: -rx, y: 0 });
    const far = glancePlan(t, seq(0.999999, 0.999999, 0));
    expect(far.inMs).toBeCloseTo(hi * t.tempo, 0);
    expect(far.x).toBeCloseTo(rx, 4);
    expect(far.y).toBe(-ry);
  });
});
