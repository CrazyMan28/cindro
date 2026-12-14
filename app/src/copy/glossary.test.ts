import { describe, expect, it } from "vitest";
import { glossary, plainWord } from "./glossary";

describe("plain-words glossary (DESIGN.md §9)", () => {
  it("has every row of the DESIGN table, each with banned words and the shown word", () => {
    const shown = glossary.map((g) => g.shown);
    for (const s of ["chat", "task", "Queue", "Cindro Core", "Tool connection", "Add-on", "Account", "Needs your OK", "Permissions", "Safety reviewer", "House rules", "Standing OK", "Off switch", "Restore point", "Activity record", "What bots may use here", "Sharing", "Remote machine", "Live card", "STOP", "Brain", "Routine"]) {
      expect(shown).toContain(s);
    }
    for (const g of glossary) expect(g.banned.length).toBeGreaterThan(0);
  });

  it("maps internal words to the word the user sees", () => {
    expect(plainWord("session")).toBe("chat");
    expect(plainWord("Daemon")).toBe("Cindro Core");
    expect(plainWord("kill switch")).toBe("Off switch");
    expect(plainWord("approval")).toBe("Needs your OK");
    expect(plainWord("banana")).toBeUndefined();
  });

  it("bans each internal word once", () => {
    const all = glossary.flatMap((g) => g.banned.map((b) => b.toLowerCase()));
    expect(new Set(all).size).toBe(all.length);
  });
});
