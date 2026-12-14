import { describe, expect, it } from "vitest";
import { UI_INTENT_EVENT, parseIntent } from "./intents";

describe("cross-window UI intents (ARCHITECTURE: one ui-intent channel)", () => {
  it("uses one Tauri event channel", () => {
    expect(UI_INTENT_EVENT).toBe("ui-intent");
  });

  it("accepts the four intent types", () => {
    expect(parseIntent({ type: "open-chat", botId: "atlas" })).toEqual({ type: "open-chat", botId: "atlas" });
    expect(parseIntent({ type: "open-settings", section: "devices" })).toEqual({ type: "open-settings", section: "devices" });
    expect(parseIntent({ type: "focus-card", cardId: "c1" })).toEqual({ type: "focus-card", cardId: "c1" });
    expect(parseIntent({ type: "summon-expand" })).toEqual({ type: "summon-expand" });
  });

  it("rejects anything else", () => {
    expect(parseIntent({ type: "open-window" })).toBeNull();
    expect(parseIntent({ type: "focus-card" })).toBeNull();
    expect(parseIntent("open-chat")).toBeNull();
    expect(parseIntent(null)).toBeNull();
  });
});
