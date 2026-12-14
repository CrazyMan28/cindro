// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { applyTheme, initialTheme } from "./applyTheme";
import { vars } from "./theme.css";
import { tokens } from "./tokens";

const css = readFileSync(join(__dirname, "tokens.css"), "utf8");
const defined = new Set([...css.matchAll(/^\s*--([a-z0-9-]+):/gm)].map((m) => m[1]));

function leaves(o: unknown, path = "vars"): [string, unknown][] {
  if (typeof o !== "object" || o === null) return [[path, o]];
  return Object.entries(o).flatMap(([k, v]) => leaves(v, `${path}.${k}`));
}

describe("theme contract", () => {
  it("points every var at the generated custom property", () => {
    expect(vars.color.bg).toBe("var(--bg)");
    expect(vars.color.terra).toBe("var(--terra)");
    expect(vars.color.terraDim).toBe("var(--terra-dim)");
    expect(vars.color.glow).toBe("var(--glow)");
    expect(vars.semantic.needsYou).toBe("var(--needs-you)");
    expect(vars.semantic.needsYouDim).toBe("var(--needs-you-dim)");
    expect(vars.semantic.live).toBe("var(--live)");
    expect(vars.semantic.failed).toBe("var(--failed)");
    expect(vars.elevation.e3.shadow).toBe("var(--e3-shadow)");
    expect(vars.radius.card).toBe("var(--radius-card)");
    expect(vars.space.s4).toBe("var(--space-s4)");
    expect(vars.duration.card).toBe("var(--dur-card)");
    expect(vars.font.serif).toBe("var(--font-serif)");
    expect(vars.font.weightBold).toBe("var(--font-weight-bold)");
    expect(vars.color.faceBlush).toBe("var(--face-blush)");
    expect(vars.color.faceOutline).toBe("var(--face-outline)");
    expect(vars.color.faceShadow).toBe("var(--face-shadow)");
    expect(vars.type.display.family).toBe("var(--type-display-family)");
    expect(vars.type.body.size).toBe("var(--type-body-size)");
  });

  it("has size, opacity and weight vars, and a case and numerals var per text style", () => {
    expect(vars.size.control).toBe("var(--size-control)");
    expect(vars.size.toggleW).toBe("var(--size-toggle-w)");
    expect(vars.opacity.disabled).toBe("var(--opacity-disabled)");
    expect(vars.weight.medium).toBe("var(--weight-medium)");
    expect(vars.type.label.transform).toBe("var(--type-label-transform)");
    expect(vars.type.timer.numeric).toBe("var(--type-timer-numeric)");
  });

  it("has a duration var for every named duration, stagger included", () => {
    expect(Object.keys(vars.duration).sort()).toEqual([...tokens.durations].sort());
    expect(vars.duration.stagger).toBe("var(--dur-stagger)");
  });

  it("maps every vars leaf to a custom property that tokens.css defines", () => {
    const bad = leaves(vars).filter(([, v]) => {
      const name = typeof v === "string" ? /^var\(--([a-z0-9-]+)\)$/.exec(v)?.[1] : undefined;
      return name === undefined || !defined.has(name);
    });
    expect(bad).toEqual([]);
  });
});

describe("applyTheme", () => {
  afterEach(() => {
    delete document.documentElement.dataset.theme;
  });
  it("sets data-theme on <html> for dark, light and system", () => {
    for (const t of ["dark", "light", "system"] as const) {
      applyTheme(t, document);
      expect(document.documentElement.dataset.theme).toBe(t);
    }
  });
});

describe("initialTheme (BRIEF §1.1: dark is the default)", () => {
  it("is dark when there is no ?theme and no saved choice", () => {
    expect(initialTheme("")).toBe("dark");
    expect(initialTheme("?gallery")).toBe("dark");
    expect(initialTheme("?theme=bogus")).toBe("dark");
  });
  it("takes ?theme first, then the saved choice", () => {
    expect(initialTheme("?theme=light")).toBe("light");
    expect(initialTheme("?theme=system")).toBe("system");
    expect(initialTheme("", "light")).toBe("light");
    expect(initialTheme("?theme=dark", "light")).toBe("dark");
    expect(initialTheme("", "nonsense")).toBe("dark");
  });
});
