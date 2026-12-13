import { describe, expect, it } from "vitest";
import { cssCurve } from "./cssCurve";

describe("cssCurve", () => {
  it("formats four numbers as a CSS cubic-bezier", () => {
    expect(cssCurve([0.3, 1.35, 0.5, 1])).toBe("cubic-bezier(0.3, 1.35, 0.5, 1)");
  });
});
