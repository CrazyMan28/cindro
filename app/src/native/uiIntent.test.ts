import { describe, expect, it } from "vitest";
import { SETTINGS_SECTIONS, UI_INTENT_EVENT, parseIntent } from "./uiIntent";

describe("cross-window UI intents (ARCHITECTURE §6.4: one ui-intent channel)", () => {
  it("uses one Tauri event channel", () => {
    expect(UI_INTENT_EVENT).toBe("ui-intent");
  });

  it("accepts the four intent types", () => {
    expect(parseIntent({ type: "open-chat", botId: "atlas" })).toEqual({ type: "open-chat", botId: "atlas" });
    expect(parseIntent({ type: "open-chat" })).toEqual({ type: "open-chat" });
    expect(parseIntent({ type: "open-settings", section: "connections" })).toEqual({ type: "open-settings", section: "connections" });
    expect(parseIntent({ type: "open-settings" })).toEqual({ type: "open-settings" });
    expect(parseIntent({ type: "focus-card", cardId: "c1" })).toEqual({ type: "focus-card", cardId: "c1" });
    expect(parseIntent({ type: "summon-expand" })).toEqual({ type: "summon-expand" });
  });

  it("rejects anything else", () => {
    expect(parseIntent({ type: "open-window" })).toBeNull();
    expect(parseIntent({ type: "focus-card" })).toBeNull();
    expect(parseIntent("open-chat")).toBeNull();
    expect(parseIntent(null)).toBeNull();
  });

  it("opens only the six Settings sections of DESIGN.md §6.12, by id", () => {
    expect(SETTINGS_SECTIONS).toEqual(["you", "bots", "connections", "permissions", "vault", "usage"]);
    for (const section of SETTINGS_SECTIONS) expect(parseIntent({ type: "open-settings", section })).toEqual({ type: "open-settings", section });
    // Panels and made-up sections are not sections.
    expect(parseIntent({ type: "open-settings", section: "devices" })).toBeNull();
    expect(parseIntent({ type: "open-settings", section: "You" })).toBeNull();
    expect(parseIntent({ type: "open-settings", section: "" })).toBeNull();
  });

  it("rejects empty or mistyped ids and drops unknown keys", () => {
    expect(parseIntent({ type: "open-chat", botId: "" })).toBeNull();
    expect(parseIntent({ type: "open-chat", botId: 5 })).toBeNull();
    expect(parseIntent({ type: "focus-card", cardId: "" })).toBeNull();
    expect(parseIntent({ type: "focus-card", cardId: 7 })).toBeNull();
    expect(parseIntent({ type: "open-chat", botId: "atlas", extra: "x" })).toEqual({ type: "open-chat", botId: "atlas" });
    expect(parseIntent({ type: "summon-expand", cardId: "c1" })).toEqual({ type: "summon-expand" });
  });
});
