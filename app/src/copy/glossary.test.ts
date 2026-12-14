import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { allowed, glossary, plainWord } from "./glossary";

const APP = resolve(__dirname, "../..");
const read = (p: string) => readFileSync(resolve(APP, p), "utf8");

/** DESIGN.md §9 as text, and its table as [internal words, shown] rows. */
function designGlossary(): { text: string; rows: { internal: string[]; shown: string }[] } {
  const design = read("docs/DESIGN.md");
  const start = design.indexOf("## 9. Plain-words glossary");
  const text = design.slice(start, design.indexOf("\n## 10.", start));
  const lines = text.split("\n");
  const head = lines.findIndex((l) => l.startsWith("| Internal"));
  const end = lines.findIndex((l, i) => i > head && !l.startsWith("|"));
  const rows = lines
    .slice(head + 2, end)
    .map((l) => l.split("|").map((c) => c.trim()))
    .filter((c) => c.length >= 4)
    .map((c) => ({
      internal: (c[1] ?? "").split(" / ").map((w) => w.replace(/\(.*\)/, "").trim().toLowerCase()),
      shown: c[2] ?? "",
    }));
  return { text, rows };
}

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
    expect(plainWord("reviewer")).toBe("Safety reviewer");
    expect(plainWord("banana")).toBeUndefined();
  });

  it("bans each internal word once", () => {
    const all = glossary.flatMap((g) => g.banned.map((b) => b.toLowerCase()));
    expect(new Set(all).size).toBe(all.length);
  });

  it("lists singular words only: plurals and spacing match by rule", () => {
    const all = glossary.flatMap((g) => g.banned.map((b) => b.toLowerCase()));
    for (const w of all) {
      for (const plural of [`${w}s`, `${w}es`, w.replace(/y$/, "ies")]) {
        if (plural !== w) expect(all, `${plural} is the plural of ${w}`).not.toContain(plural);
      }
    }
    expect(plainWord("sessions")).toBe("chat");
    expect(plainWord("Kill switches")).toBe("Off switch");
    expect(plainWord("kill-switch")).toBe("Off switch");
    expect(plainWord("policies")).toBe("Permissions");
    expect(plainWord("Daemons")).toBe("Cindro Core");
    expect(plainWord("Judges")).toBe("Safety reviewer");
    expect(plainWord("profiles")).toBe("Brain");
    expect(plainWord("task queues")).toBe("Queue");
    expect(plainWord("audit logs")).toBe("Activity record");
    expect(plainWord("check-ins")).toBe("Routine");
    expect(plainWord("MCP servers")).toBe("Tool connection");
  });

  it("matches the DESIGN.md §9 table, row for row", () => {
    const { rows } = designGlossary();
    expect(rows.length).toBe(glossary.length);
    for (const g of glossary) {
      const banned = [...g.banned].map((b) => b.toLowerCase()).sort();
      const row = rows.find((r) => [...r.internal].sort().join("|") === banned.join("|"));
      expect(row, `DESIGN.md §9 has a row for ${banned.join(" / ")}`).toBeDefined();
      expect(row?.shown.startsWith(g.shown), `${banned.join(" / ")} shows "${g.shown}"`).toBe(true);
    }
  });

  it("allows a few fixed phrases, each documented in DESIGN.md §9", () => {
    const { text } = designGlossary();
    const phrases = allowed.map((a) => a.phrase);
    expect(phrases).toEqual(expect.arrayContaining(["Safety reviewer", "Privacy policy", "browser profile", "home-screen widget", "Grant … access"]));
    for (const a of allowed) {
      expect(text, `DESIGN.md §9 documents "${a.phrase}"`).toContain(a.phrase);
      expect(a.why.length).toBeGreaterThan(0);
      for (const ex of a.examples) expect(new RegExp(`^(?:${a.pattern})$`, "iu").test(ex), `${a.phrase} allows "${ex}"`).toBe(true);
    }
  });

  it("documents every exemption the copy lint honours in DESIGN.md §9", () => {
    const { text } = designGlossary();
    for (const s of ["<Detailed>", "<DetailedOnly>", "`detailed:`", "`/detailed/`", "`*Detailed.tsx`", "`*DetailedOnly.tsx`"]) expect(text).toContain(s);
  });

  it("has one source: glossary.json, read by this module and by the copy lint", () => {
    const ts = read("src/copy/glossary.ts");
    const lint = read("tools/lint-rules/glossary-copy.js");
    for (const src of [ts, lint]) {
      expect(src).toMatch(/glossary\.json/);
      // No second copy of the table.
      expect(src).not.toMatch(/"Cindro Core"/);
      expect(src).not.toMatch(/"Safety reviewer"/);
    }
  });
});
