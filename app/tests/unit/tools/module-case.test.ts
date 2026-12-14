/**
 * Windows and macOS file systems ignore case. Two modules in one folder whose names differ only
 * in case (`ModeChip.tsx` and `modeChip.ts`) are the same import there, `./ModeChip` resolves to
 * the `.ts` one, and the Windows installer build fails with a missing export while Linux passes.
 */
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const app = join(import.meta.dirname, "../../..");
const MODULE = /\.(ts|tsx|mts|cts|js|jsx|mjs)$/;

function dirs(dir: string): string[] {
  return [dir, ...readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() && name !== "node_modules" ? dirs(p) : [];
  })];
}

/** Module paths (extension dropped) that share one folder and differ only in case. */
function caseClashes(root: string): string[] {
  return dirs(root).flatMap((dir) => {
    const seen = new Map<string, Set<string>>();
    for (const name of readdirSync(dir)) {
      if (!MODULE.test(name)) continue;
      const stem = name.replace(MODULE, "");
      const key = stem.toLowerCase();
      seen.set(key, (seen.get(key) ?? new Set()).add(stem));
    }
    return [...seen.values()]
      .filter((stems) => stems.size > 1)
      .map((stems) => [...stems].sort().map((s) => relative(app, join(dir, s))).join(" <> "));
  });
}

describe("module names", () => {
  it("no two modules in src or tests differ only in case", () => {
    expect([...caseClashes(join(app, "src")), ...caseClashes(join(app, "tests"))]).toEqual([]);
  });
});
