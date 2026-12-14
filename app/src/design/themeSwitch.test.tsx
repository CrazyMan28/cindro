/**
 * P01 review (UI M1): switching the theme never shows a half-dark, half-light frame. Where the
 * WebView has view transitions the new theme is revealed in one go (a circle from the control
 * that was pressed, a plain cross-fade otherwise); where it doesn't, every transition is off for
 * the frame the theme changes in. A theme picked at launch (`?theme=`) must be a real choice.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { launchTheme } from "./applyTheme";
import { noteThemeOrigin, switchTheme } from "./themeSwitch";

const root = () => document.documentElement;

afterEach(() => {
  delete root().dataset.theme;
  delete root().dataset.themeSwitching;
  delete root().dataset.themeReveal;
  delete root().dataset.motion;
  Reflect.deleteProperty(document, "startViewTransition");
  vi.restoreAllMocks();
});

describe("launchTheme", () => {
  it("is the ?theme= choice only when it is a real one", () => {
    expect(launchTheme("?theme=light")).toBe("light");
    expect(launchTheme("?theme=foo")).toBeUndefined();
    expect(launchTheme("")).toBeUndefined();
  });
});

describe("switchTheme", () => {
  it("without view transitions, turns transitions off for the frame the theme changes in", async () => {
    root().dataset.theme = "dark";
    switchTheme("light");
    expect(root().dataset.theme).toBe("light");
    expect(root().dataset.themeSwitching).toBe("");
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    expect(root().dataset.themeSwitching).toBeUndefined();
  });

  it("with view transitions, swaps the theme inside one, revealed from the pressed control", async () => {
    root().dataset.theme = "dark";
    let finish: () => void = () => undefined;
    const start = vi.fn((cb: () => void) => {
      cb();
      return { ready: Promise.resolve(), finished: new Promise<void>((r) => { finish = r; }) };
    });
    Object.assign(document, { startViewTransition: start });
    const animate = vi.fn();
    Object.assign(root(), { animate });
    noteThemeOrigin(10, 20);
    switchTheme("light");
    expect(start).toHaveBeenCalledTimes(1);
    expect(root().dataset.theme).toBe("light");
    expect(root().dataset.themeReveal).toBe("");
    await Promise.resolve();
    await Promise.resolve();
    expect(animate).toHaveBeenCalledWith(
      expect.objectContaining({ clipPath: [expect.stringContaining("at 10px 20px"), expect.stringContaining("at 10px 20px")] }),
      expect.objectContaining({ pseudoElement: "::view-transition-new(root)" }),
    );
    finish();
    await new Promise((r) => setTimeout(r, 0));
    expect(root().dataset.themeReveal).toBeUndefined();
  });

  it("another client's change (no pressed control) is a plain cross-fade", () => {
    root().dataset.theme = "dark";
    const start = vi.fn((cb: () => void) => {
      cb();
      return { ready: Promise.resolve(), finished: Promise.resolve() };
    });
    Object.assign(document, { startViewTransition: start });
    switchTheme("light");
    expect(start).toHaveBeenCalledTimes(1);
    expect(root().dataset.themeReveal).toBeUndefined();
  });

  it("does nothing when the theme is already the one asked", () => {
    root().dataset.theme = "light";
    const start = vi.fn();
    Object.assign(document, { startViewTransition: start });
    switchTheme("light");
    expect(start).not.toHaveBeenCalled();
  });
});
