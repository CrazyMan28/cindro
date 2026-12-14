/** L03: card pins share Core's `ui.prefs.pins` with the Team's bot pins (PLAN L03 build notes). */
import { describe, expect, it } from "vitest";
import { cardPin, MAX_PINS, parseCardPin, splitPins, withBotPins, withCardPin, withoutCardPin } from "./widgets";

describe("card pins", () => {
  it("a card pin names its chat and card", () => {
    expect(cardPin("s1", "widget_a")).toBe("card:s1:widget_a");
    expect(parseCardPin("card:s1:widget_a")).toEqual({ sessionId: "s1", cardId: "widget_a" });
    expect(parseCardPin("card:s1:__todo__:s1")).toEqual({ sessionId: "s1", cardId: "__todo__:s1" });
    expect(parseCardPin("forge")).toBeUndefined();
    expect(parseCardPin("card:")).toBeUndefined();
    expect(parseCardPin("card:s1:")).toBeUndefined();
  });

  it("splits bots from cards, in order", () => {
    expect(splitPins(["forge", "card:s1:widget_a", "atlas", "card:s2:widget_b"])).toEqual({ bots: ["forge", "atlas"], cards: ["card:s1:widget_a", "card:s2:widget_b"] });
  });

  it("saving bot pins keeps the card pins", () => {
    expect(withBotPins(["forge", "card:s1:widget_a"], ["atlas", "forge"])).toEqual(["atlas", "forge", "card:s1:widget_a"]);
  });

  it("pinning a card keeps the bots, once each, and refuses past 24", () => {
    expect(withCardPin(["forge"], "s1", "widget_a")).toEqual(["forge", "card:s1:widget_a"]);
    expect(withCardPin(["forge", "card:s1:widget_a"], "s1", "widget_a")).toEqual(["forge", "card:s1:widget_a"]);
    const full = Array.from({ length: MAX_PINS }, (_, i) => `b${String(i)}`);
    expect(withCardPin(full, "s1", "widget_a")).toBeUndefined();
    expect(withoutCardPin(["forge", "card:s1:widget_a"], "s1", "widget_a")).toEqual(["forge"]);
  });
});
