/** P08: which memories a chat's newest turn used, from `memory.usage` rows (no Core field says so). */
import { describe, expect, it } from "vitest";
import "../protocol/contractA/methods";
import { methodDef } from "../protocol/contractA/registry";
import { agoPhrase, earlierVersions, exportName, usedThisTurn } from "./memory";

/** Core's epoch is `<brain>:<generation>` (plus a boot nonce for the api brain): a string. */
const row = (turn: number, epoch: string, id: string, text?: string, reason = "match") => ({ turn, epoch, id, reason, layer: "semantic", tokens: 1, ts: turn, ...(text ? { text } : {}) });

describe("usedThisTurn", () => {
  it("takes the (epoch, turn) of Core's first row: it lists the newest first", () => {
    expect(usedThisTurn([row(3, "claude:2", "c", "C"), row(2, "claude:2", "b", "B"), row(7, "codex:1", "a", "old brain")]).map((r) => r.text)).toEqual(["C"]);
  });

  it("never compares epochs: a brain switched back is still the newest", () => {
    // claude → codex → claude: "codex:1" sorts after "claude:2", but it is older.
    expect(usedThisTurn([row(1, "claude:2", "n", "Now"), row(5, "codex:1", "o", "Codex turn")]).map((r) => r.text)).toEqual(["Now"]);
  });

  it("never compares turns: after a Core restart turn 1 is newer than turn 15 of the same epoch", () => {
    expect(usedThisTurn([row(1, "claude:0", "n", "new"), row(15, "claude:0", "o", "old")]).map((r) => r.text)).toEqual(["new"]);
  });

  it("counts only memories: not the goal, skills, episodes, work or the mode", () => {
    const rows = [row(1, "api:1:9f3c", "m1", "Likes oat milk"), row(1, "api:1:9f3c", "goal", "the session goal", "goal"), row(1, "api:1:9f3c", "skill:planning"), row(1, "api:1:9f3c", "ep:4", "x"), row(1, "api:1:9f3c", "work:2", "y"), row(1, "api:1:9f3c", "mode", "z")];
    expect(usedThisTurn(rows).map((r) => r.text)).toEqual(["Likes oat milk"]);
  });

  it("nothing used is an empty list", () => {
    expect(usedThisTurn([])).toEqual([]);
  });
});

describe("memory.usage's shape", () => {
  it("takes Core's string epoch (and an old numeric one as a string)", () => {
    const def = methodDef("memory.usage");
    const r = def?.result.safeParse({ session_id: "s", usage: [row(1, "claude:0", "m1", "A"), { ...row(1, "x", "m2", "B"), epoch: 3 }] });
    expect(r?.success).toBe(true);
    expect((r?.data as { usage: { epoch: unknown }[] }).usage.map((u) => u.epoch)).toEqual(["claude:0", "3"]);
  });
});

describe("earlierVersions", () => {
  it("shows a replaced wording once (Core lists it as its old row and as a revision), newest first, keeping who replaced it", () => {
    const rows = [
      { memory_id: "m1", text: "Lives in Lisbon", at: 200, kind: "superseded" },
      { memory_id: "m1", text: "Lives in Lisbon", at: 190, by: "user", reason: "superseded", kind: "edit" },
      { memory_id: "m1", text: "Lives in Lisboa", at: 100, by: "model", reason: "", kind: "edit" },
    ];
    expect(earlierVersions(rows)).toEqual([
      { memory_id: "m1", text: "Lives in Lisbon", at: 200, by: "user", kind: "superseded" },
      { memory_id: "m1", text: "Lives in Lisboa", at: 100, by: "model", reason: "", kind: "edit" },
    ]);
  });

  it("orders newest first even when Core walks the chain oldest first", () => {
    const rows = [{ memory_id: "a", text: "one", at: 1, kind: "edit" }, { memory_id: "a", text: "two", at: 5, kind: "edit" }];
    expect(earlierVersions(rows).map((r) => r.text)).toEqual(["two", "one"]);
  });
});

describe("exportName", () => {
  it("dates the copy by the person's own calendar, not UTC's", () => {
    // Half past midnight on New Year's Day, local time: UTC may still be on the old year.
    expect(exportName(new Date(2026, 0, 1, 0, 30))).toBe("cindro-memories-2026-01-01.json");
    expect(exportName(new Date(2026, 11, 31, 23, 45))).toBe("cindro-memories-2026-12-31.json");
  });
});

describe("agoPhrase (P08 review m4: \"Saved 5 h\" read as clipped)", () => {
  const now = Date.UTC(2026, 11, 14, 12);
  it("says how long ago, in words that end", () => {
    expect(agoPhrase(now - 5 * 3_600_000, now)).toBe("5 h ago");
    expect(agoPhrase(now - 2 * 86_400_000, now)).toBe("2 d ago");
    expect(agoPhrase(now - 10_000, now)).toBe("just now");
  });
  it("names the day for anything older than a week", () => {
    expect(agoPhrase(now - 30 * 86_400_000, now)).toMatch(/^on \w+ \d+$/);
  });
});
