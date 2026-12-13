import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { contrastReport, MARKERS, spliceReport } from "../../../tools/contrast-report.ts";
import { tokens } from "../../../src/design/tokens.ts";

const APP = resolve(__dirname, "../../..");
const design = () => readFileSync(join(APP, "docs/DESIGN.md"), "utf8");

describe("tools/contrast-report.ts (DESIGN §11 figures, computed, never hand-typed)", () => {
  it("reports each pair's range in both themes against its floor", () => {
    const r = contrastReport(tokens);
    expect(r).toContain("| Text and controls | Dark | Light | Floor |");
    expect(r).toMatch(/\| `fg` on bg, s1, s2, s3, s4 \| \d+\.\d\d–\d+\.\d\d:1 \| \d+\.\d\d–\d+\.\d\d:1 \| 7:1 \|/);
    expect(r).toMatch(/\| `needsYouOnInk` on `fg` \(hold ring on the ink pill\) \| \d+\.\d\d:1 \| \d+\.\d\d:1 \| 3:1 \|/);
  });

  it("DESIGN.md §11 holds exactly the current report", () => {
    const doc = design();
    expect(doc).toContain(MARKERS.start);
    expect(spliceReport(doc, contrastReport(tokens))).toBe(doc);
  });

  it("splices a new report between the markers and leaves the rest alone", () => {
    const doc = `a\n${MARKERS.start}\nold\n${MARKERS.end}\nb\n`;
    expect(spliceReport(doc, "new")).toBe(`a\n${MARKERS.start}\nnew\n${MARKERS.end}\nb\n`);
  });
});
