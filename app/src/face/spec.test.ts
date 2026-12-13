import { describe, expect, it } from "vitest";
import { faceSpec } from "./spec";

const [vx, vy, vw, vh] = faceSpec.viewBox;
const inside = (x: number, y: number, r = 0) => x - r >= vx && x + r <= vx + vw && y - r >= vy && y + r <= vy + vh;
const sd = faceSpec.stateDecor;

describe("face spec decor geometry", () => {
  it("orbits are cartesian satellites on one circle about the orbit centre", () => {
    for (const st of ["working", "using_tool"] as const) {
      const [cx, cy] = sd[st].center;
      expect(sd[st].center).toEqual([50, 52]);
      for (const [x, y] of sd[st].orbit) expect(Math.hypot(x - cx, y - cy), `${st} (${String(x)},${String(y)})`).toBeCloseTo(50, 1);
    }
    expect(sd.working.orbit).toEqual([[50, 2, 3.4], [99.24, 60.68, 2.4]]);
    expect(sd.using_tool.orbit).toEqual([[50, 2, 3], [50, 102, 2.4]]);
  });

  it("every decor point stays inside the viewBox padding, orbits through their whole spin", () => {
    for (const st of ["working", "using_tool"] as const) {
      const [cx, cy] = sd[st].center;
      for (const [x, y, r] of sd[st].orbit) {
        const d = Math.hypot(x - cx, y - cy);
        for (let a = 0; a < 360; a += 5) {
          const t = (a * Math.PI) / 180;
          expect(inside(cx + d * Math.sin(t), cy - d * Math.cos(t), r), `${st} orbit at ${String(a)}deg`).toBe(true);
        }
      }
    }
    for (const [x, y, r] of sd.thinking.dots) expect(inside(x, y, r), `dot ${String(x)}`).toBe(true);
    for (const st of ["blocked", "approval", "alert"] as const) {
      const [x, y, r] = sd[st].badge;
      expect(inside(x, y, r), st).toBe(true);
    }
    for (const [x, y] of sd.sleeping.zz) expect(inside(x, y), `zz ${String(x)}`).toBe(true);
    // Wave paths are "M x y Q cx cy x y": the ends are on the curve, the apex is halfway to the control.
    for (const w of sd.listening.waves) {
      const [x0, y0, qx, qy, x1, y1] = (w.match(/-?\d*\.?\d+/g) ?? []).map(Number) as [number, number, number, number, number, number];
      expect(inside(x0, y0) && inside(x1, y1), w).toBe(true);
      expect(inside((x0 + 2 * qx + x1) / 4, (y0 + 2 * qy + y1) / 4), w).toBe(true);
    }
  });

  it("badges carry a glyph: ? needs an answer, ! approval and urgent", () => {
    expect(sd.blocked.glyph).toBe("?");
    expect(sd.approval.glyph).toBe("!");
    expect(sd.alert.glyph).toBe("!");
    expect(faceSpec.details.badgeGlyph.size).toBeGreaterThan(0);
    expect(faceSpec.details.badgeMinPx).toBe(40);
  });

  it("small faces drop the busy decor below minDecorSizePx", () => {
    expect(faceSpec.timers.minDecorSizePx).toBe(32);
    expect(faceSpec.timers.minDecorSizePx).toBeGreaterThan(faceSpec.timers.minLiveSizePx);
  });

  it("decor edges (orbit and thinking dots, hearts) have a thin ink edge", () => {
    expect(faceSpec.details.edge).toEqual({ stroke: 0.8, opacity: 0.35 });
  });

  it("scan plays on the look layer; every other trick on the react layer", () => {
    expect(faceSpec.tricks.scan.layer).toBe("look");
    const others = Object.entries(faceSpec.tricks).filter(([n]) => n !== "scan");
    for (const [n, t] of others) expect(t.layer ?? "react", n).toBe("react");
  });

  it("trick expressions hold for the spec's trick and tap durations", () => {
    expect(faceSpec.timers.trickDurationMs).toBe(1150);
    expect(faceSpec.timers.tapTrickDurationMs).toBe(1200);
  });
});
