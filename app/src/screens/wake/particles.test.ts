/**
 * The wake's particle burst (MOTION §2: particles and glow are one canvas layer run by one rAF
 * loop that stops when nothing plays). The physics is a pure step so it is testable and the
 * loop knows when to stop.
 */
import { describe, expect, it } from "vitest";
import { ms } from "../../design/motion";
import { tokens } from "../../design/tokens";
import { burst, PARTICLE_COUNT, alive, glowAt, step } from "./particles";

const seq = (values: number[]) => {
  let i = 0;
  return () => values[i++ % values.length] ?? 0;
};

describe("burst", () => {
  it("makes PARTICLE_COUNT particles at the origin, flying outwards", () => {
    const ps = burst({ x: 100, y: 50 }, seq([0, 0.25, 0.5, 0.75]));
    expect(ps).toHaveLength(PARTICLE_COUNT);
    for (const p of ps) {
      expect(p.x).toBe(100);
      expect(p.y).toBe(50);
      expect(Math.hypot(p.vx, p.vy)).toBeGreaterThan(0);
      expect(p.life).toBe(1);
    }
  });

  it("is deterministic for the same random source", () => {
    expect(burst({ x: 0, y: 0 }, seq([0.1, 0.9]))).toEqual(burst({ x: 0, y: 0 }, seq([0.1, 0.9])));
  });
});

describe("step", () => {
  it("moves particles along their velocity and fades them", () => {
    const [p] = burst({ x: 0, y: 0 }, seq([0]));
    if (!p) throw new Error("no particle");
    const [q] = step([p], 16);
    if (!q) throw new Error("particle vanished too early");
    expect(q.x).not.toBe(p.x);
    expect(q.life).toBeLessThan(1);
  });

  it("lets every particle die within the wakeParticles token, so the loop stops", () => {
    let ps = burst({ x: 0, y: 0 }, seq([0.3, 0.6, 0.9]));
    let t = 0;
    while (alive(ps) && t < 10_000) {
      ps = step(ps, 16);
      t += 16;
    }
    expect(alive(ps)).toBe(false);
    expect(ps).toHaveLength(0);
    expect(t).toBeLessThanOrEqual(ms("wakeParticles") + 16);
  });

  it("does nothing for no time", () => {
    const ps = burst({ x: 3, y: 4 }, seq([0.5]));
    expect(step(ps, 0)).toEqual(ps);
  });
});

describe("a burst you can see (UI review: the particles stayed inside the face)", () => {
  const faceR = tokens.size.wakeFace / 2;
  const rim = faceR - tokens.size.wakeRimInset;

  it("starts every particle on the face's rim, flying straight out", () => {
    const ps = burst({ x: 100, y: 50 }, seq([0.1, 0.4, 0.7]), rim);
    for (const p of ps) {
      expect(Math.hypot(p.x - 100, p.y - 50)).toBeCloseTo(rim, 5);
      // Outwards: the velocity points the same way as the spawn offset.
      expect((p.x - 100) * p.vx + (p.y - 50) * p.vy).toBeGreaterThan(0);
    }
  });

  it("flies every particle clear of the face before it fades", () => {
    let ps = burst({ x: 0, y: 0 }, seq([0, 0.5, 0.99]), rim);
    let farthest = 0;
    let nearestAtHalfLife = Infinity;
    for (let t = 0; alive(ps); t += 16) {
      ps = step(ps, 16);
      for (const p of ps) {
        const d = Math.hypot(p.x, p.y);
        farthest = Math.max(farthest, d);
        if (p.life <= 0.5 && p.life > 0.45) nearestAtHalfLife = Math.min(nearestAtHalfLife, d);
      }
    }
    // Half way through its life every particle is already outside the face, and the burst
    // reaches well past it.
    expect(nearestAtHalfLife).toBeGreaterThan(faceR);
    expect(farthest).toBeGreaterThan(faceR * 2);
  });

  it("is big enough to see: 2 px and up", () => {
    for (const p of burst({ x: 0, y: 0 }, seq([0, 0.5, 0.99]), rim)) expect(p.size).toBeGreaterThanOrEqual(2);
  });

  it("drifts up a little, like embers", () => {
    const [p] = burst({ x: 0, y: 0 }, seq([0]), rim);
    if (!p) throw new Error("no particle");
    const flat = { ...p, vx: 0.3, vy: 0 };
    const [q] = step([flat], 100);
    expect(q?.vy ?? 0).toBeLessThan(0);
  });
});

describe("glowAt (the glow on the same canvas, MOTION §2)", () => {
  it("rises from nothing, peaks, then settles to its resting glow by the end of the burst and stays", () => {
    expect(glowAt(0)).toBe(0);
    const samples = Array.from({ length: 50 }, (_, i) => glowAt((i * ms("wakeParticles")) / 49));
    expect(Math.max(...samples)).toBeCloseTo(tokens.opacity.wakeGlowPeak, 2);
    expect(glowAt(ms("wakeParticles"))).toBeCloseTo(tokens.opacity.wakeGlowRest, 5);
    expect(glowAt(ms("wakeParticles") * 3)).toBeCloseTo(tokens.opacity.wakeGlowRest, 5);
  });
});
