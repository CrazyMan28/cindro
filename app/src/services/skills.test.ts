/** P08: a skill's edit shows its changes line by line before it is saved (Core keeps no history). */
import { describe, expect, it } from "vitest";
import { lineDiff } from "./skills";

describe("lineDiff", () => {
  it("marks removed and added lines and keeps the rest", () => {
    expect(lineDiff("a\nb\nc", "a\nx\nc")).toEqual([
      { op: "same", text: "a" },
      { op: "del", text: "b" },
      { op: "add", text: "x" },
      { op: "same", text: "c" },
    ]);
  });

  it("an unchanged text has no changes", () => {
    expect(lineDiff("a\nb", "a\nb").every((l) => l.op === "same")).toBe(true);
  });

  it("from nothing, every line is added", () => {
    expect(lineDiff("", "a\nb")).toEqual([{ op: "add", text: "a" }, { op: "add", text: "b" }]);
  });
});
