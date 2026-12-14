/** P08: a skill's edit shows its changes line by line before it is saved (Core keeps no history). */
import { describe, expect, it } from "vitest";
import { lineDiff, skillSlug, takenBy } from "./skills";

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

describe("skillSlug (Core's folder name for a skill)", () => {
  it("lower-cases, turns spaces and / into -, drops punctuation and collapses dashes", () => {
    expect(skillSlug("Weekly Report")).toBe("weekly-report");
    expect(skillSlug("weekly  report!")).toBe("weekly-report");
    expect(skillSlug("weekly-report")).toBe("weekly-report");
    expect(skillSlug("a/b c_d")).toBe("a-b-c_d");
    expect(skillSlug("Plan.v2")).toBe("planv2");
    expect(skillSlug("Über Plan")).toBe("über-plan");
  });

  it("a name with nothing usable becomes Core's fallback, skill", () => {
    expect(skillSlug("!!!")).toBe("skill");
    expect(skillSlug("")).toBe("skill");
  });

  it("takenBy finds the skill Core would overwrite, whatever its spelling", () => {
    expect(takenBy("weekly report!", ["Weekly Report", "planning"])).toBe("Weekly Report");
    expect(takenBy("standup", ["Weekly Report"])).toBeUndefined();
  });
});
