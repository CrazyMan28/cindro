/** P08: which memories a chat's newest turn used, from `memory.usage` rows (no Core field says so). */
import { describe, expect, it } from "vitest";
import { usedThisTurn } from "./memory";

const row = (turn: number, epoch: number, id: string, text?: string, reason = "match") => ({ turn, epoch, id, reason, layer: "semantic", tokens: 1, ts: turn, ...(text ? { text } : {}) });

describe("usedThisTurn", () => {
  it("takes the newest (epoch, turn), never the turn alone", () => {
    expect(usedThisTurn([row(7, 1, "a", "old epoch"), row(2, 2, "b", "B"), row(3, 2, "c", "C")]).map((r) => r.text)).toEqual(["C"]);
  });

  it("counts only memories: not the goal, skills, episodes, work or the mode", () => {
    const rows = [row(1, 1, "m1", "Likes oat milk"), row(1, 1, "goal", "the session goal", "goal"), row(1, 1, "skill:planning"), row(1, 1, "ep:4", "x"), row(1, 1, "work:2", "y"), row(1, 1, "mode", "z")];
    expect(usedThisTurn(rows).map((r) => r.text)).toEqual(["Likes oat milk"]);
  });

  it("nothing used is an empty list", () => {
    expect(usedThisTurn([])).toEqual([]);
  });
});
