/** L01: the Stage's pure parts: where a point lands on the desktop, keys in Core's form, words. */
import { describe, expect, it } from "vitest";
import { appRow, deskPoint, keyCombo, locationWords, scrollStep, typedChar } from "./stage";

const box = { left: 0, top: 0, width: 800, height: 600 };

describe("deskPoint (letterbox-aware, 0..1 of the picture)", () => {
  it("the middle of a letterboxed 16:9 picture in a 4:3 box is 0.5, 0.5", () => {
    expect(deskPoint(box, 1600, 900, 400, 300)).toEqual({ nx: 0.5, ny: 0.5 });
  });

  it("the picture's corners map to 0 and 1", () => {
    expect(deskPoint(box, 1600, 900, 0, 75)).toEqual({ nx: 0, ny: 0 });
    expect(deskPoint(box, 1600, 900, 800, 525)).toEqual({ nx: 1, ny: 1 });
  });

  it("a point in the bars is not on the desktop", () => {
    expect(deskPoint(box, 1600, 900, 400, 20)).toBeNull();
    expect(deskPoint(box, 1600, 900, 400, 580)).toBeNull();
  });

  it("pillarboxes a tall picture", () => {
    // 900×1600 in 800×600: the picture is 337.5 wide, from x=231.25.
    expect(deskPoint(box, 900, 1600, 400, 300)).toEqual({ nx: 0.5, ny: 0.5 });
    expect(deskPoint(box, 900, 1600, 100, 300)).toBeNull();
  });

  it("a box that is zoomed or moved is read from its own rectangle", () => {
    expect(deskPoint({ left: 100, top: 50, width: 1600, height: 900 }, 1600, 900, 900, 500)).toEqual({ nx: 0.5, ny: 0.5 });
  });

  it("no picture yet means no point", () => {
    expect(deskPoint(box, 0, 0, 400, 300)).toBeNull();
  });
});

describe("keyCombo (Core's lowercase combos)", () => {
  const k = (key: string, mods: Partial<Record<"ctrlKey" | "altKey" | "shiftKey" | "metaKey", boolean>> = {}) => keyCombo({ key, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods });
  it("names special keys", () => {
    expect(k("Enter")).toBe("enter");
    expect(k("Backspace")).toBe("backspace");
    expect(k("Escape")).toBe("escape");
    expect(k("ArrowLeft")).toBe("left");
    expect(k("Tab", { shiftKey: true })).toBe("shift+tab");
    expect(k("F5")).toBe("f5");
    expect(k(" ", { ctrlKey: true })).toBe("ctrl+space");
  });
  it("joins modifiers in Core's order", () => {
    expect(k("l", { ctrlKey: true })).toBe("ctrl+l");
    expect(k("T", { ctrlKey: true, shiftKey: true })).toBe("ctrl+shift+t");
    expect(k("Delete", { ctrlKey: true, altKey: true })).toBe("ctrl+alt+delete");
    expect(k("a", { metaKey: true })).toBe("super+a");
  });
  it("a lone modifier is nothing to send", () => {
    expect(k("Shift", { shiftKey: true })).toBeNull();
    expect(k("Control", { ctrlKey: true })).toBeNull();
  });
});

describe("typedChar", () => {
  const t = (key: string, mods: Partial<Record<"ctrlKey" | "altKey" | "metaKey", boolean>> = {}) => typedChar({ key, ctrlKey: false, altKey: false, metaKey: false, ...mods });
  it("a printable character with no Ctrl, Alt or Meta is typed text", () => {
    expect(t("a")).toBe("a");
    expect(t("A")).toBe("A");
    expect(t(" ")).toBe(" ");
    expect(t("é")).toBe("é");
  });
  it("anything else is a key, not text", () => {
    expect(t("Enter")).toBeNull();
    expect(t("l", { ctrlKey: true })).toBeNull();
    expect(t("a", { metaKey: true })).toBeNull();
  });
});

describe("scrollStep", () => {
  it("keeps each step within Core's ±1200", () => {
    expect(scrollStep(5000)).toBe(1200);
    expect(scrollStep(-5000)).toBe(-1200);
    expect(scrollStep(37.6)).toBe(38);
  });
});

describe("locationWords", () => {
  it("names where the computer runs", () => {
    expect(locationWords("Atlas", { location: "cindro-core", isolated: true })).toBe("Atlas's server desktop");
    expect(locationWords("Atlas", { location: "local", isolated: true })).toBe("Isolated desktop on your laptop");
    expect(locationWords("Atlas", { location: "local", isolated: false })).toBe("Desktop on this computer");
    expect(locationWords("Atlas", undefined)).toBeUndefined();
  });
});

describe("appRow", () => {
  it("keeps only the name, words and id: never the command line or file path", () => {
    const row = appRow({ id: "firefox", name: "Firefox", comment: "Browse", exec: "/usr/bin/firefox", path: "/x.desktop", terminal: false });
    expect(row).toEqual({ id: "firefox", name: "Firefox", comment: "Browse" });
  });
});
