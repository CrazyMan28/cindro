/**
 * L02 DoD: xterm loads lazily and stays outside the main bundle. Only the terminal module may
 * import it, and only `CodeView` loads that module, with a dynamic import.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "../../../src");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : [];
  });
}

describe("xterm stays out of the main bundle", () => {
  const all = files(SRC).map((f) => ({ f: relative(SRC, f), code: readFileSync(f, "utf8") }));

  it("only screens/stage/Terminal.tsx imports @xterm", () => {
    const users = all.filter(({ code }) => /from\s+["']@xterm\//.test(code) || /import\s*\(?\s*["']@xterm\//.test(code)).map(({ f }) => f);
    expect(users).toEqual(["screens/stage/Terminal.tsx"]);
  });

  it("the terminal module is only ever imported dynamically", () => {
    const statics = all.filter(({ code }) => /from\s+["'][./]+[^"']*\/?Terminal["']/.test(code)).map(({ f }) => f);
    expect(statics).toEqual([]);
    const dynamics = all.filter(({ code }) => /import\(\s*["'][./]+[^"']*Terminal["']\s*\)/.test(code)).map(({ f }) => f);
    expect(dynamics).toEqual(["screens/stage/CodeView.tsx"]);
  });
});
