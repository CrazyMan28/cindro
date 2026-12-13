// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { applyTheme } from "./applyTheme";
import { vars } from "./theme.css";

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
