import { describe, expect, it } from "vitest";
import { contrast } from "./contrast";
import { tokens } from "./tokens";

type Scheme = "dark" | "light";
const palette = (scheme: Scheme): Record<string, string> =>
  scheme === "dark" ? { ...tokens.color } : { ...tokens.color, ...tokens.light };

describe("generated tokens", () => {
  it("carry the DESIGN.md additions", () => {
    expect(tokens.type.display).toEqual({ size: 40, weight: 600, tracking: -1.2, line: 1.1 });
    expect(tokens.motion.skeletonDelay).toBe(150);
    expect(tokens.motion.skeletonMin).toBe(300);
    expect(tokens.motion.doneHold).toBe(6000);
    expect(tokens.springs.morph).toEqual({ stiffness: 260, damping: 30, mass: 1 });
  });
});

describe("contrast (WCAG 2.x)", () => {
  it("computes the known black/white ratio", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#777777", "#777777")).toBeCloseTo(1, 5);
  });

  for (const scheme of ["dark", "light"] as const) {
    const c = palette(scheme);
    const at = (fg: string, bg: string) => contrast(c[fg] ?? "", c[bg] ?? "");

    it(`${scheme}: fg is ≥ 7:1 on every surface`, () => {
      for (const s of ["bg", "s1", "s2", "s3", "s4"]) expect(at("fg", s), s).toBeGreaterThanOrEqual(7);
    });
    it(`${scheme}: mut is ≥ 4.5:1 on every surface`, () => {
      for (const s of ["bg", "s1", "s2", "s3", "s4"]) expect(at("mut", s), s).toBeGreaterThanOrEqual(4.5);
    });
    it(`${scheme}: faint is ≥ 4.5:1 on bg, s1 and s2 (the only surfaces it may sit on)`, () => {
      for (const s of ["bg", "s1", "s2"]) expect(at("faint", s), s).toBeGreaterThanOrEqual(4.5);
    });
  }
});
