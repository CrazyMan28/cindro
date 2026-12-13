/** F09: route params and overlay search params (PLAN F09). Bad values fall back; nothing throws. */
import { describe, expect, it } from "vitest";
import { inboxSegment, parseSearch, taskKind, INBOX_SEGMENTS, TASK_KINDS } from "./search";

describe("search params", () => {
  it("keeps the known overlays", () => {
    expect(parseSearch({ sheet: "safety", ask: "find my notes", panel: "work", card: "c_1" })).toEqual({
      sheet: "safety", ask: "find my notes", panel: "work", card: "c_1",
    });
  });
  it("drops unknown sheets, junk types and unknown keys", () => {
    expect(parseSearch({ sheet: "settings", ask: 3, card: { x: 1 }, panel: "", evil: "<script>" })).toEqual({});
  });
  it("takes the deep-link overlays", () => {
    expect(parseSearch({ unlock: "ch_abc", voice: "1", preview: "p-9" })).toEqual({ unlock: "ch_abc", voice: true, preview: "p-9" });
    expect(parseSearch({ voice: "0" })).toEqual({});
  });
  it("caps the ask text", () => {
    expect(parseSearch({ ask: "x".repeat(5000) }).ask).toHaveLength(500);
  });
});

describe("route params", () => {
  it("task kinds", () => {
    expect(TASK_KINDS).toEqual(["computer", "app", "code", "browser", "canvas", "replay"]);
    expect(taskKind("code")).toBe("code");
    expect(taskKind("terminal")).toBeUndefined();
  });
  it("inbox segments fall back to needs-you", () => {
    expect(INBOX_SEGMENTS).toEqual(["needs-you", "updates", "messages"]);
    expect(inboxSegment("updates")).toBe("updates");
    expect(inboxSegment("captures")).toBe("needs-you");
  });
});
