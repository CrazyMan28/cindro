/** L03: what a bot's app may say to Cindro, and nothing more (PLAN L03 build notes). */
import { describe, expect, it } from "vitest";
import { APP_SANDBOX, appFrameUrl, parseAppMessage, themeMessage } from "./apps";

describe("the app frame", () => {
  it("is sandboxed to scripts and forms: never same-origin, top navigation, popups or modals", () => {
    const tokens = APP_SANDBOX.split(" ");
    expect(tokens.sort()).toEqual(["allow-forms", "allow-scripts"]);
    for (const banned of ["allow-same-origin", "allow-top-navigation", "allow-popups", "allow-modals", "allow-downloads"]) expect(APP_SANDBOX).not.toContain(banned);
  });

  it("loads from cindro-app://<botId>/ only, and refuses an odd bot id", () => {
    expect(appFrameUrl("forge")).toBe("cindro-app://forge/");
    expect(appFrameUrl("../x")).toBeUndefined();
    expect(appFrameUrl("a b")).toBeUndefined();
    expect(appFrameUrl("")).toBeUndefined();
  });
});

describe("parseAppMessage", () => {
  it("takes ready and resize", () => {
    expect(parseAppMessage({ v: 1, type: "ready" })).toEqual({ v: 1, type: "ready" });
    expect(parseAppMessage({ v: 1, type: "resize", height: 320 })).toEqual({ v: 1, type: "resize", height: 320 });
  });

  it("drops anything else: other types, extra fields, bad heights, old versions", () => {
    for (const m of [
      { v: 1, type: "call", method: "vault.get" },
      { v: 1, type: "ready", token: "x" },
      { v: 1, type: "resize", height: 0 },
      { v: 1, type: "resize", height: 99_999 },
      { v: 2, type: "ready" },
      { type: "ready" },
      "ready",
      null,
    ]) expect(parseAppMessage(m)).toBeUndefined();
  });

  it("Cindro only ever tells the app the theme", () => {
    expect(themeMessage("dark")).toEqual({ v: 1, type: "theme", theme: "dark" });
  });
});
