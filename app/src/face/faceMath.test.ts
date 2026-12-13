import { describe, expect, it } from "vitest";
import fixtures from "../../../design/face-fixtures.json" with { type: "json" };
import {
  bodyShape,
  composeTransform,
  cubicBezier,
  framesFor,
  keyframesFor,
  pickExpression,
  sample,
  type Transform,
} from "./faceMath";
import { faceSpec } from "./spec";

const close = (got: Transform, want: Transform, where: string) => {
  for (const k of ["tx", "ty", "sx", "sy", "rot"] as const) {
    expect(Math.abs(got[k] - want[k]), `${where} ${k}: ${String(got[k])} vs ${String(want[k])}`).toBeLessThanOrEqual(1e-3);
  }
};

describe("face motion matches design/face-fixtures.json (every sample within 1e-3)", () => {
  it("covers every loop with frames and every trick", () => {
    const loops = Object.entries(faceSpec.stateLoops).filter(([, l]) => l.frames.length).map(([n]) => n);
    expect(Object.keys(fixtures.loops).sort()).toEqual(loops.sort());
    expect(Object.keys(fixtures.tricks).sort()).toEqual(Object.keys(faceSpec.tricks).sort());
  });

  for (const [name, want] of Object.entries(fixtures.loops)) {
    it(`loop ${name}`, () => {
      const loop = faceSpec.stateLoops[name as keyof typeof faceSpec.stateLoops];
      fixtures.samples.forEach((p, i) => { close(sample(loop.curve, loop.frames, p), want[i] as Transform, `${name}@${String(p)}`); });
    });
  }

  for (const [name, want] of Object.entries(fixtures.tricks)) {
    it(`trick ${name}`, () => {
      const trick = faceSpec.tricks[name as keyof typeof faceSpec.tricks];
      fixtures.samples.forEach((p, i) => { close(sample(trick.curve, framesFor(name), p), want[i] as Transform, `${name}@${String(p)}`); });
    });
  }

  for (const [name, c] of Object.entries(fixtures.curves)) {
    it(`curve ${name}`, () => {
      const [x1, y1, x2, y2] = c.curve as [number, number, number, number];
      const f = cubicBezier(x1, y1, x2, y2);
      c.u.forEach((u, i) => { expect(Math.abs(f(u) - (c.y[i] ?? NaN))).toBeLessThanOrEqual(1e-3); });
    });
  }

  it("clamps progress outside 0..1", () => {
    const l = faceSpec.stateLoops.idle;
    expect(sample(l.curve, l.frames, -1)).toEqual(sample(l.curve, l.frames, 0));
    expect(sample(l.curve, l.frames, 2)).toEqual(sample(l.curve, l.frames, 1));
  });

  it("a trick with `same` borrows that trick's frames", () => {
    expect(framesFor("hop2")).toBe(faceSpec.tricks.hop.frames);
    expect(() => framesFor("nope")).toThrow(/unknown trick/);
  });
});

describe("composeTransform", () => {
  it("pivots, then translates, rotates and scales (motionModel.compose)", () => {
    expect(composeTransform({ tx: 1, ty: -2, sx: 1.1, sy: 0.9, rot: 5 }, [50, 88])).toBe(
      "translate(50px, 88px) translate(1px, -2px) rotate(5deg) scale(1.1, 0.9) translate(-50px, -88px)",
    );
  });
});

describe("keyframesFor (compiled once for the compositor, no per-frame JS)", () => {
  it("emits one keyframe per spec frame with its offset, transform and the segment curve", () => {
    const k = keyframesFor("hop");
    const frames = faceSpec.tricks.hop.frames;
    expect(k).toHaveLength(frames.length);
    const { easing, ...first } = k[0] ?? { easing: "" };
    expect(first).toEqual({ offset: 0, transform: composeTransform({ tx: 0, ty: 0, sx: 1, sy: 1, rot: 0 }, [50, 88]) });
    // The spec's own curve numbers, not a round trip through the formatter under test.
    expect(/^cubic-bezier\((.*)\)$/.exec(easing)?.[1]).toBe(faceSpec.tricks.hop.curve.join(", "));
    expect(k[2]?.offset).toBe(0.44);
    expect(k[2]?.transform).toContain("translate(0px, -17px)");
  });

  it("uses the trick's own pivot when it has one", () => {
    expect(keyframesFor("bigjump")[0]?.transform.startsWith("translate(50px, 52px)")).toBe(true);
  });

  it("reads loops too, and borrows frames for `same` tricks", () => {
    expect(keyframesFor("idle", "loop")).toHaveLength(3);
    expect(keyframesFor("hop2")).toHaveLength(faceSpec.tricks.hop.frames.length);
    expect(keyframesFor("offline", "loop")).toEqual([]);
  });
});

describe("pickExpression (expressions.pick, first match wins)", () => {
  it.each([
    ["idle", "love", "love"],
    ["happy", "dizzy", "dizzy"],
    ["idle", "wink", "wink"],
    ["happy", undefined, "happy"],
    ["idle", "blush", "happy"],
    ["sleeping", undefined, "sleep"],
    ["surprised", undefined, "wide"],
    ["alert", undefined, "wide"],
    ["idle", "zoom", "wide"],
    ["working", undefined, "normal"],
    ["idle", "hop", "normal"],
  ] as const)("state %s, trick %s -> %s", (state, trick, want) => {
    expect(pickExpression(state, trick)).toBe(want);
  });
});

describe("bodyShape", () => {
  it("resolves aliases and falls back to blob", () => {
    expect(bodyShape("squircle")).toBe(faceSpec.bodies.blob);
    expect(bodyShape("cloud")).toBe(faceSpec.bodies.cloud);
    expect(bodyShape("nope")).toBe(faceSpec.bodies.blob);
  });
});
