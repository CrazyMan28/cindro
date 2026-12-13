// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { applyTheme } from "./applyTheme";
import { vars } from "./theme.css";

describe("theme contract", () => {
  it("points every var at the generated custom property", () => {
    expect(vars.color.bg).toBe("var(--bg)");
    expect(vars.color.amberDim).toBe("var(--amber-dim)");
    expect(vars.color.faceInk).toBe("var(--face-ink)");
    expect(vars.semantic.needsYou).toBe("var(--needs-you)");
    expect(vars.semantic.failed).toBe("var(--failed)");
    expect(vars.elevation.e3.shadow).toBe("var(--e3-shadow)");
    expect(vars.radius.r3).toBe("var(--radius-r3)");
    expect(vars.space.s4).toBe("var(--space-s4)");
    expect(vars.duration.fast).toBe("var(--dur-fast)");
    expect(vars.font.sans).toBe("var(--font-sans)");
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
