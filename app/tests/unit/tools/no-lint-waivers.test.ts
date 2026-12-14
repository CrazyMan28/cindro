/** PLAN DoD: no lint waivers in the app's code. */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const app = join(import.meta.dirname, "../../..");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return files(p);
    return /\.(ts|tsx|mts)$/.test(name) ? [p] : [];
  });
}

describe("no lint waivers", () => {
  it("src, tests and tools never disable a lint rule", () => {
    const waived = ["src", "tests", "tools"]
      .flatMap((d) => files(join(app, d)))
      .filter((f) => !f.endsWith("no-lint-waivers.test.ts"))
      .filter((f) => /eslint-disable/.test(readFileSync(f, "utf8")));
    expect(waived).toEqual([]);
  });
});
