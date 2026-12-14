/**
 * The wake's particle burst (MOTION §2: particles and glow are one canvas layer run by one rAF
 * loop that stops when nothing plays). The physics is a pure step so it is testable and the
 * loop knows when to stop.
 */
import { describe, expect, it } from "vitest";
import { ms } from "../../design/motion";
import { burst, PARTICLE_COUNT, alive, step } from "./particles";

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
