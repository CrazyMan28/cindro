/** P08: a skill's edit shows its changes line by line before it is saved (Core keeps no history). */
import { describe, expect, it } from "vitest";
import { foldSame, lineDiff, skillSlug, takenBy } from "./skills";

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

describe("foldSame (P08 review M13: the changes were below the fold)", () => {
  it("keeps one line either side of a change and folds the rest of a long same run", () => {
    const before = ["# Plan", "Think first", "## Steps", "1. Read", "2. Write", "3. Check", "4. Ship"].join("\n");
    const after = ["# Plan", "Think first", "## Steps", "1. Read", "2. Write", "3. Review", "4. Ship"].join("\n");
    expect(foldSame(lineDiff(before, after))).toEqual([
      { op: "fold", count: 4 },
      { op: "same", text: "2. Write" },
      { op: "del", text: "3. Check" },
      { op: "add", text: "3. Review" },
      { op: "same", text: "4. Ship" },
    ]);
  });
  it("leaves a short same run alone: folding two lines saves nothing", () => {
    expect(foldSame(lineDiff("a\nb\nc\nd", "a\nb\nc\nx")).map((d) => d.op)).toEqual(["same", "same", "same", "del", "add"]);
  });
  it("folds between two changes, keeping a line of context on each side", () => {
    const before = ["x", "1", "2", "3", "4", "5", "y"].join("\n");
    const after = ["X", "1", "2", "3", "4", "5", "Y"].join("\n");
    expect(foldSame(lineDiff(before, after))).toEqual([
      { op: "del", text: "x" }, { op: "add", text: "X" },
      { op: "same", text: "1" }, { op: "fold", count: 3 }, { op: "same", text: "5" },
      { op: "del", text: "y" }, { op: "add", text: "Y" },
    ]);
  });
});
