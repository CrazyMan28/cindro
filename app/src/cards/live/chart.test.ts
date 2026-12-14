/** L03: chart and canvas geometry for a live card, drawn as SVG (PLAN L03 build notes). */
import { describe, expect, it } from "vitest";
import { canvasShapes, chartModel } from "./chart";

const box = { w: 300, h: 150 };

describe("chartModel", () => {
  it("line: one point per value, scaled into the box, y going up", () => {
    const m = chartModel("line", ["a", "b", "c"], [{ label: "CPU", values: [0, 50, 100] }], box);
    expect(m.min).toBe(0);
    expect(m.max).toBe(100);
    const pts = m.series[0]?.points ?? [];
    expect(pts).toHaveLength(3);
    expect(pts[0]?.[0]).toBeLessThan(pts[2]?.[0] ?? 0);
    expect(pts[0]?.[1]).toBeGreaterThan(pts[2]?.[1] ?? 0);
    for (const [x, y] of pts) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(box.w);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(box.h);
    }
  });

  it("a flat series still gets a range", () => {
    const m = chartModel("area", [], [{ label: "x", values: [5, 5] }], box);
    expect(m.max).toBeGreaterThan(m.min);
  });

  it("bar: a bar per value per series, none past the box", () => {
    const m = chartModel("bar", ["a", "b"], [{ label: "x", values: [1, 2] }, { label: "y", values: [3, 4] }], box);
    expect(m.bars).toHaveLength(4);
    for (const b of m.bars) {
      expect(b.h).toBeGreaterThanOrEqual(0);
      expect(b.y + b.h).toBeLessThanOrEqual(box.h + 0.001);
    }
  });

  it("pie and donut: slices of the first series, summing to the full turn", () => {
    const m = chartModel("pie", ["a", "b", "c"], [{ label: "x", values: [1, 1, 2] }], box);
    expect(m.slices).toHaveLength(3);
    expect(m.slices[0]?.start).toBe(0);
    expect(m.slices.at(-1)?.end).toBeCloseTo(Math.PI * 2);
    expect(m.slices[2]?.label).toBe("c");
    expect(chartModel("donut", [], [{ label: "x", values: [0, 0] }], box).slices).toEqual([]);
  });

  it("scatter reads {x,y} points", () => {
    const m = chartModel("scatter", [], [{ label: "x", values: [{ x: 0, y: 0 }, { x: 10, y: 5 }] }], box);
    expect(m.series[0]?.points).toHaveLength(2);
  });

  it("non-numbers are skipped, not drawn at zero", () => {
    const m = chartModel("line", [], [{ label: "x", values: [1, "two", null, 3] }], box);
    expect(m.series[0]?.points).toHaveLength(2);
  });
});

describe("canvasShapes", () => {
  it("maps each op to an SVG shape and drops what isn't allowed", () => {
    const s = canvasShapes([
      { op: "circle", x: 5, y: 5, r: 3, fill: "#ff0000" },
      { op: "rect", x: 0, y: 0, w: 4, h: 2, radius: 1 },
      { op: "line", x1: 0, y1: 0, x2: 4, y2: 4, stroke: "#000", width: 2 },
      { op: "ellipse", x: 1, y: 1, rx: 2, ry: 1 },
      { op: "path", points: [[0, 0], [4, 0], [4, 4]], close: true },
      { op: "image", href: "https://x" },
      { op: "circle", x: 1, y: 1, r: -2 },
    ]);
    expect(s.map((x) => x.tag)).toEqual(["circle", "rect", "line", "ellipse", "path"]);
    expect(s[0]?.attrs).toMatchObject({ cx: 5, cy: 5, r: 3, fill: "#ff0000" });
    expect(s[1]?.attrs).toMatchObject({ x: 0, y: 0, width: 4, height: 2, rx: 1 });
    expect(s[2]?.attrs).toMatchObject({ x1: 0, y1: 0, x2: 4, y2: 4, stroke: "#000", strokeWidth: 2 });
    expect(s[4]?.attrs.d).toBe("M0 0L4 0L4 4Z");
  });
});
