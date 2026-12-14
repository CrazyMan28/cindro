/** F09: route params and overlay search params (PLAN F09). Bad values fall back; nothing throws. */
import { describe, expect, it } from "vitest";
import { inboxSegment, isId, parseSearch, taskKind, INBOX_SEGMENTS, TASK_KINDS } from "./search";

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
  it("keeps an untrusted deep link's confirm flag, and only as true", () => {
    expect(parseSearch({ unlock: "ch_abc", confirm: "1" })).toEqual({ unlock: "ch_abc", confirm: true });
    expect(parseSearch({ confirm: "yes" })).toEqual({});
  });

  it("keeps a known chat intent (S03 Hire a bot) and drops any other", () => {
    expect(parseSearch({ intent: "hire" })).toEqual({ intent: "hire" });
    expect(parseSearch({ intent: "delete-everything" })).toEqual({});
  });
  it("keeps a row key to ring (S09 #10) and drops one that isn't a token", () => {
    expect(parseSearch({ row: "notify:12" })).toEqual({ row: "notify:12" });
    expect(parseSearch({ row: "capture:c_1" })).toEqual({ row: "capture:c_1" });
    expect(parseSearch({ row: "<b>x</b>" })).toEqual({});
    expect(parseSearch({ row: 12 })).toEqual({});
  });
  it("caps the ask text", () => {
    expect(parseSearch({ ask: "x".repeat(5000) }).ask).toHaveLength(500);
  });
});

describe("ids (route params, deep links, overlays)", () => {
  it("take letters, digits and _ . : - up to 128, starting with a letter or digit", () => {
    for (const ok of ["exec", "s_1", "p.9", "a:b-c", "9", "x".repeat(128)]) expect(isId(ok), ok).toBe(true);
  });
  it("refuse . and .., a leading dot or dash, and anything longer", () => {
    for (const bad of [".", "..", ".hidden", "-x", "_x", ":x", "", "x".repeat(129), "a/b", "a b"]) expect(isId(bad), bad).toBe(false);
    expect(parseSearch({ panel: "..", card: "." })).toEqual({});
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
