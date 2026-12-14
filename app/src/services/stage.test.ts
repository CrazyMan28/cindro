/** L01: the Stage's pure parts: where a point lands on the desktop, keys in Core's form, words. */
import { describe, expect, it } from "vitest";
import "../protocol/contractA/methods";
import { CoreError } from "../protocol/contractA/errors";
import { methodMeta } from "../protocol/contractA/registry";
import { appRow, controlsFor, deskPoint, deskRatio, keyCombo, liveWidth, locationWords, pictureWords, pinchZoom, scrollStep, typedChar } from "./stage";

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

describe("keyCombo names only keys the engine's table knows (computer_use_mcp/vkbd.py KEY_CODES)", () => {
  // Every name the engine's resolve_combo accepts that a keyboard can make.
  const ENGINE = new Set([
    "ctrl", "shift", "alt", "super", "enter", "tab", "backspace", "escape", "space", "capslock", "delete", "insert",
    "up", "down", "left", "right", "home", "end", "pageup", "pagedown", "minus", "equal", "leftbrace", "rightbrace",
    "semicolon", "apostrophe", "grave", "backslash", "comma", "period", "slash", "printscreen", "scrolllock", "pause", "menu",
    "kp0", "kp1", "kp2", "kp3", "kp4", "kp5", "kp6", "kp7", "kp8", "kp9", "kpenter", "kpplus", "kpminus", "kpasterisk", "kpslash", "kpdot",
    ..."abcdefghijklmnopqrstuvwxyz1234567890".split(""),
    ...Array.from({ length: 24 }, (_, i) => `f${String(i + 1)}`),
  ]);
  const k = (key: string, code: string, mods: Partial<Record<"ctrlKey" | "altKey" | "shiftKey" | "metaKey", boolean>> = {}) =>
    keyCombo({ key, code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods });
  it.each([
    ["-", "Minus", { ctrlKey: true }, "ctrl+minus"],
    ["=", "Equal", { ctrlKey: true }, "ctrl+equal"],
    ["+", "Equal", { ctrlKey: true, shiftKey: true }, "ctrl+shift+equal"],
    ["/", "Slash", { ctrlKey: true }, "ctrl+slash"],
    ["[", "BracketLeft", { ctrlKey: true }, "ctrl+leftbrace"],
    ["]", "BracketRight", { ctrlKey: true }, "ctrl+rightbrace"],
    [";", "Semicolon", { ctrlKey: true }, "ctrl+semicolon"],
    ["'", "Quote", { ctrlKey: true }, "ctrl+apostrophe"],
    ["`", "Backquote", { ctrlKey: true }, "ctrl+grave"],
    ["\\", "Backslash", { ctrlKey: true }, "ctrl+backslash"],
    [",", "Comma", { ctrlKey: true }, "ctrl+comma"],
    [".", "Period", { ctrlKey: true }, "ctrl+period"],
    ["!", "Digit1", { ctrlKey: true, shiftKey: true }, "ctrl+shift+1"],
    ["PrintScreen", "PrintScreen", {}, "printscreen"],
    ["ContextMenu", "ContextMenu", {}, "menu"],
    ["Pause", "Pause", {}, "pause"],
    ["ScrollLock", "ScrollLock", {}, "scrolllock"],
    ["F13", "F13", {}, "f13"],
    ["Enter", "NumpadEnter", {}, "enter"],
    ["*", "NumpadMultiply", { ctrlKey: true }, "ctrl+kpasterisk"],
    // A Cyrillic layout: the key's own letter is not Latin, so the key's place names it.
    ["ф", "KeyA", { ctrlKey: true }, "ctrl+a"],
    // A German layout: the key marked Z (where US has Y) is still Z on the computer.
    ["z", "KeyY", { ctrlKey: true }, "ctrl+z"],
  ] as const)("%s (%s) → %s", (key, code, mods, want) => {
    const got = k(key, code, mods);
    expect(got).toBe(want);
    for (const part of got?.split("+") ?? []) expect(ENGINE.has(part), part).toBe(true);
  });
  it("a key the engine has no name for is not sent", () => {
    expect(k("Dead", "BracketLeft")).toBeNull();
    expect(k("Process", "KeyA")).toBeNull();
    expect(k("Unidentified", "")).toBeNull();
    expect(k("€", "", { ctrlKey: true })).toBeNull();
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
  it("AltGr (Ctrl and Alt together on Windows) types its character", () => {
    expect(typedChar({ key: "@", ctrlKey: true, altKey: true, metaKey: false, altGraph: true })).toBe("@");
    expect(typedChar({ key: "€", ctrlKey: false, altKey: true, metaKey: false, altGraph: true })).toBe("€");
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
    expect(locationWords("Atlas", { location: "local", isolated: false })).toBe("Desktop on your laptop");
    expect(locationWords("Atlas", undefined)).toBeUndefined();
  });
});

describe("appRow", () => {
  it("keeps only the name, words and id: never the command line or file path", () => {
    const row = appRow({ id: "firefox", name: "Firefox", comment: "Browse", exec: "/usr/bin/firefox", path: "/x.desktop", terminal: false });
    expect(row).toEqual({ id: "firefox", name: "Firefox", comment: "Browse" });
  });
});

describe("pictureWords", () => {
  const err = (code: string) => ({ state: "error" as const, error: new CoreError(code, "SECRET") });
  it("says what the picture is doing, never Core's words", () => {
    expect(pictureWords("Atlas", { state: "waiting" }, false)).toBe("Waking Atlas's computer…");
    expect(pictureWords("Atlas", { state: "waiting" }, true)).toBe("Reconnecting video…");
    expect(pictureWords("Atlas", err("no_agent_desktop"), false)).toBe("Atlas has no computer yet");
    expect(pictureWords("Atlas", err("forbidden"), false)).toBe("This device can't watch Atlas's computer");
    expect(pictureWords("Atlas", err("desktop_busy"), false)).toBe("Too many people are watching. Try again in a moment.");
    expect(pictureWords("Atlas", err("stalled"), true)).toBe("The picture stopped");
    expect(pictureWords("Atlas", err("not_confirmed"), false)).toBe("Watching needs your fingerprint");
    expect(pictureWords("Atlas", err("timeout"), false)).toBe("Can't show the screen right now");
  });
});

describe("controlsFor (who holds the controls, from Core's status)", () => {
  const st = (o: Record<string, boolean>) => ({ user_control: false, held_by_you: false, controller_connected: false, input_ready: false, up: true, suspended: false, state: "ready", ...o });
  it("nobody: yours to take", () => {
    expect(controlsFor(st({}), undefined)).toBe("free");
  });
  it("you hold them", () => {
    expect(controlsFor(st({ user_control: true, held_by_you: true, controller_connected: true }), undefined)).toBe("yours");
  });
  it("another app that is still connected holds them", () => {
    expect(controlsFor(st({ user_control: true, controller_connected: true }), undefined)).toBe("other");
  });
  it("held for a window that has gone (its socket closed): yours to take back or hand back", () => {
    expect(controlsFor(st({ user_control: true, controller_connected: false }), undefined)).toBe("stranded");
  });
  it("a bot with no computer has nothing to take", () => {
    expect(controlsFor(undefined, new CoreError("no_agent_desktop", "x"))).toBe("none");
    expect(controlsFor(undefined, undefined)).toBe("unknown");
  });
});

describe("desktop.input is never replayed", () => {
  it("is not mutating, so it never carries a request_id or waits in the outbox", () => {
    expect(methodMeta("desktop.input")?.mutating).toBeFalsy();
    expect(methodMeta("widget.viewing")?.mutating).toBeFalsy();
    expect(methodMeta("desktop.takeover.status")?.mutating).toBeFalsy();
    expect(methodMeta("agent_desktop.info")?.mutating).toBeFalsy();
  });
});

describe("pinchZoom (two fingers zoom 1–3× and pan; local only)", () => {
  const box = { width: 400, height: 300 };
  const none = { scale: 1, x: 0, y: 0 };
  it("zooms about where the fingers are, so the edges can be reached", () => {
    // Spread twice as far apart around the top-left corner: that corner stays put.
    expect(pinchZoom(none, { x: 0, y: 0 }, { x: 0, y: 0 }, 2, box)).toEqual({ scale: 2, x: 0, y: 0 });
    // Around the bottom-right corner: the picture moves so that corner stays under the fingers.
    expect(pinchZoom(none, { x: 400, y: 300 }, { x: 400, y: 300 }, 2, box)).toEqual({ scale: 2, x: -400, y: -300 });
  });
  it("two fingers moving together pan a zoomed picture, never past its edges", () => {
    const z = { scale: 2, x: -200, y: -150 };
    expect(pinchZoom(z, { x: 200, y: 150 }, { x: 250, y: 150 }, 1, box)).toEqual({ scale: 2, x: -150, y: -150 });
    expect(pinchZoom(z, { x: 200, y: 150 }, { x: 900, y: 150 }, 1, box)).toEqual({ scale: 2, x: 0, y: -150 });
  });
  it("stays between 1× and 3×; back at 1× it is where it started", () => {
    expect(pinchZoom(none, { x: 200, y: 150 }, { x: 200, y: 150 }, 10, box).scale).toBe(3);
    expect(pinchZoom({ scale: 2, x: -100, y: -50 }, { x: 200, y: 150 }, { x: 200, y: 150 }, 0.1, box)).toEqual({ scale: 1, x: 0, y: 0 });
  });
});

describe("deskRatio", () => {
  it("is the desktop's own shape, 16:9 until Core has said", () => {
    expect(deskRatio({ width: 1600, height: 1000 })).toBeCloseTo(1.6);
    expect(deskRatio(undefined)).toBeCloseTo(16 / 9);
    expect(deskRatio({ width: 0, height: 0 })).toBeCloseTo(16 / 9);
  });
});

describe("liveWidth", () => {
  it("is the view's width in device pixels, between Core's 96 and 1920", () => {
    expect(liveWidth(800, 1)).toBe(800);
    expect(liveWidth(800, 2)).toBe(1600);
    expect(liveWidth(1100, 2)).toBe(1920);
    expect(liveWidth(640, 1.5)).toBe(960);
    expect(liveWidth(40, 1)).toBe(96);
    expect(liveWidth(800, 0)).toBe(800);
  });
});
