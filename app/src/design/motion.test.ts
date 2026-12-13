import { describe, expect, it } from "vitest";
import { durations, ease, enter, exit, ms, seconds, springs } from "./motion";
import { tokens } from "./tokens";

describe("motion", () => {
  it("maps the token springs to Motion spring transitions", () => {
    expect(springs.tap).toEqual({ type: "spring", stiffness: 600, damping: 40, mass: 1 });
    expect(springs.land).toEqual({ type: "spring", stiffness: 380, damping: 34, mass: 1 });
    expect(springs.morph).toEqual({ type: "spring", stiffness: 260, damping: 30, mass: 1 });
    expect(springs.glide).toEqual({ type: "spring", stiffness: 220, damping: 28, mass: 1 });
  });

  it("reads every duration from the tokens", () => {
    expect(durations.skeletonDelay).toBe(tokens.motion.skeletonDelay);
    expect(durations.hold).toBe(600);
    expect(ms("card")).toBe(220);
    expect(seconds("fast")).toBeCloseTo(0.15);
  });

  it("exposes the three curves", () => {
    expect(ease.ease).toEqual([0.2, 0.8, 0.2, 1]);
    expect(ease.spring).toEqual([0.34, 1.56, 0.64, 1]);
    expect(ease.soft).toEqual([0.4, 0, 0.2, 1]);
  });

  it("builds enter and exit transitions per DESIGN.md §7.3", () => {
    expect(enter("card")).toEqual({ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] });
    // Exit: fade only, 150 ms, soft.
    expect(exit()).toEqual({ duration: 0.15, ease: [0.4, 0, 0.2, 1] });
  });
});
