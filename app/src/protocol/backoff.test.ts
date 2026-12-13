import { describe, expect, it } from "vitest";
import vectors from "../../tests/vectors/backoff.json";
import { controlBackoff } from "./backoff";

describe("control backoff (tests/vectors/backoff.json, shared with Rust)", () => {
  for (const c of vectors.cases) {
    it(`attempt ${String(c.attempt)}, r ${String(c.r)} -> ${String(c.ms)} ms`, () => {
      expect(controlBackoff(c.attempt, () => c.r)).toBeCloseTo(c.ms, 3);
    });
  }
  it("never goes below 80% of 1 s or above 120% of 30 s", () => {
    for (let a = 0; a < 40; a++) {
      const d = controlBackoff(a, Math.random);
      expect(d).toBeGreaterThanOrEqual(800);
      expect(d).toBeLessThanOrEqual(36_000);
    }
  });
});
