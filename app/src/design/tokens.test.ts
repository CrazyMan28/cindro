import { describe, expect, it } from "vitest";
import { contrast } from "./contrast";
import { tokens } from "./tokens";

type Scheme = "dark" | "light";
const palette = (scheme: Scheme): Record<string, string> =>
  scheme === "dark" ? { ...tokens.color } : { ...tokens.color, ...tokens.light };

describe("B+ Paper plus tokens (BRIEF §1, look.css values)", () => {
  it("dark is the default and light is complete", () => {
    expect(tokens.color.bg).toBe("#14110d");
    expect(tokens.light.bg).toBe("#f4efe6");
    // Every dark colour has a light twin: light is never an afterthought.
    expect(Object.keys(tokens.light).sort()).toEqual(Object.keys(tokens.color).sort());
  });

  it("terracotta means needs you, blue live, green done, red failed", () => {
    expect(tokens.semantic).toEqual({ needsYou: "terra", live: "blue", verified: "green", failed: "red", info: "blue" });
    expect(tokens.color.terra).toBe("#ec8d5f");
    expect(tokens.light.terra).toBe("#c4562b");
  });

  it("has a glow colour in both themes (used only for a bot waiting on you)", () => {
    expect(tokens.color.glow).toBe("#f0a9408c");
    expect(tokens.light.glow).toBe("#ec963c99");
  });

  it("face colours: rosy blush (never the failed red), an outline only on paper, a shadow that shows in dark", () => {
    const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
    for (const c of [tokens.color, tokens.light]) {
      expect(c.faceBlush).not.toBe(c.red);
      const [r, g, b] = rgb(c.faceBlush);
      // Warm rosy pink: red leads, and blue sits above green.
      expect(r).toBeGreaterThan(b);
      expect(b).toBeGreaterThan(g);
    }
    expect(tokens.color.faceOutline).toBe("#00000000");
    expect(tokens.light.faceOutline).toBe(tokens.light.line2);
    expect(contrast(tokens.color.faceShadow, tokens.color.bg)).toBeGreaterThanOrEqual(3);
    expect(tokens.light.faceShadow).toBe(tokens.light.faceInk);
  });

  it("has a bold weight for small glyphs (face zz and badge marks)", () => {
    expect(tokens.font.weightBold).toBe(700);
  });

  it("uses Instrument Serif for display and Inter for UI", () => {
    expect(tokens.font.serif[0]).toBe("Instrument Serif");
    expect(tokens.font.sans[0]).toBe("Inter");
    expect(tokens.type.display.family).toBe("serif");
    expect(tokens.type.h1.family).toBe("serif");
    expect(tokens.type.body.family).toBe("sans");
    expect(tokens.type.mono.family).toBe("mono");
  });

  it("carries the MOTION.md §2 values", () => {
    const m = tokens.motion;
    expect([m.tap, m.fade, m.card, m.big, m.stagger, m.staggerMax, m.breathe]).toEqual([120, 120, 220, 420, 40, 8, 2400]);
    expect([m.hold, m.skeletonDelay, m.skeletonMin, m.doneHold]).toEqual([600, 150, 300, 6000]);
    expect(tokens.springs.card).toEqual({ stiffness: 420, damping: 34, mass: 1 });
    expect(tokens.springs.big).toEqual({ stiffness: 260, damping: 30, mass: 1 });
    expect(tokens.springs.land).toEqual({ stiffness: 300, damping: 22, mass: 1 });
  });
});

describe("contrast (WCAG 2.x)", () => {
  it("computes the known black/white ratio", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#777777", "#777777")).toBeCloseTo(1, 5);
  });

  it("reads #RRGGBBAA and ignores the alpha", () => {
    expect(contrast("#000000ff", "#ffffff80")).toBeCloseTo(21, 5);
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
    it(`${scheme}: status text (terra, blue, green, red, amber) is ≥ 4.5:1 on every surface`, () => {
      for (const t of ["terraText", "blueText", "greenText", "redText", "amberText"])
        for (const s of ["bg", "s1", "s2", "s3", "s4"]) expect(at(t, s), `${t} on ${s}`).toBeGreaterThanOrEqual(4.5);
    });
    it(`${scheme}: ink-filled buttons are readable`, () => {
      expect(at("inkFg", "fg")).toBeGreaterThanOrEqual(7);
    });
  }
});
