import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const APP = resolve(__dirname, "../../..");

/** Every vanilla-extract style file in src/ (the generated tokens are not .css.ts). */
function styleFiles(dir = join(APP, "src")): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return styleFiles(p);
    return n.endsWith(".css.ts") ? [p] : [];
  });
}

/** Sizes, opacities, weights and text styles hard-coded in a style file. */
function rawValues(src: string): string[] {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");
  const found: string[] = [];
  // A bare number as a property value (0 and 1 are not sizes: margin 0, flex 1).
  for (const m of code.matchAll(/\b([a-zA-Z]+):\s*(-?\d*\.?\d+)\s*[,}\n]/g)) {
    if (m[2] !== "0" && m[2] !== "1") found.push(`${m[1] ?? ""}: ${m[2] ?? ""}`);
  }
  for (const m of code.matchAll(/-?\d*\.?\d+px\b/g)) found.push(m[0]);
  for (const m of code.matchAll(/"(uppercase|tabular-nums)"/g)) found.push(m[0]);
  // Viewport lengths (88dvh, 12vh) are tokens too; only the whole screen (100) is not a size.
  for (const m of code.matchAll(/\b(\d*\.?\d+)d?v[hw]\b/g)) if (m[1] !== "100") found.push(m[0]);
  return found;
}

describe("style files use size, opacity, weight and type tokens, never raw values", () => {
  it("finds raw values (self-check)", () => {
    expect(rawValues("style({ minHeight: 44, top: 3, flex: 1, margin: 0 })")).toEqual(["minHeight: 44", "top: 3"]);
    expect(rawValues('style({ opacity: .45, fontWeight: 500,\n transform: "translateX(18px)", textTransform: "uppercase" })')).toEqual([
      "opacity: .45",
      "fontWeight: 500",
      "18px",
      '"uppercase"',
    ]);
    expect(rawValues("style({ width: vars.size.knob }) // 22px")).toEqual([]);
    expect(rawValues('style({ maxHeight: "88dvh", top: "12vh", height: "100dvh", width: "100vw" })')).toEqual(["88dvh", "12vh"]);
  });

  for (const f of styleFiles()) {
    it(relative(APP, f), () => {
      expect(rawValues(readFileSync(f, "utf8"))).toEqual([]);
    });
  }
});
