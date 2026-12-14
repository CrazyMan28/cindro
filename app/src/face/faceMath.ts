/**
 * Face motion math (face-spec `motionModel`). `sample` is the reference sampler that matches
 * `design/face-fixtures.json` within 1e-3. `keyframesFor` compiles the same frames once into
 * Web Animations keyframes: each keyframe carries its segment's curve as `easing`, and every
 * keyframe has the same transform function list, so the browser interpolates each value as
 * `a + (b - a) * e` exactly like `sample`. The compositor runs the face; React never renders per frame.
 */
import { cssCurve } from "../design/cssCurve";
import { faceSpec, type Body, type Curve, type Expression, type Frame, type Pair, type StateName, type TrickName } from "./spec";

export interface Transform {
  tx: number;
  ty: number;
  sx: number;
  sy: number;
  rot: number;
}

const PROPS = ["tx", "ty", "sx", "sy", "rot"] as const;
const DEFAULTS: Transform = { ...faceSpec.motionModel.defaults };

/** CSS cubic-bezier: solve x(s) = u by bisection, return y(s). y may overshoot. */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): (u: number) => number {
  const bx = (s: number) => 3 * (1 - s) ** 2 * s * x1 + 3 * (1 - s) * s ** 2 * x2 + s ** 3;
  const by = (s: number) => 3 * (1 - s) ** 2 * s * y1 + 3 * (1 - s) * s ** 2 * y2 + s ** 3;
  return (u) => {
    if (u <= 0) return 0;
    if (u >= 1) return 1;
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      if (bx(mid) < u) lo = mid;
      else hi = mid;
    }
    return by((lo + hi) / 2);
  };
}

const full = (f: Frame): Transform => {
  const out = { ...DEFAULTS };
  for (const k of PROPS) out[k] = f[k] ?? DEFAULTS[k];
  return out;
};

const sorted = (frames: readonly Frame[]) => [...frames].sort((a, b) => a.t - b.t);

/** The transform at progress p (0..1) through `frames`, eased per segment by `curve`. */
export function sample(curve: Curve, frames: readonly Frame[], p: number): Transform {
  const ease = cubicBezier(...curve);
  const fr = sorted(frames);
  const q = Math.min(Math.max(p, 0), 1);
  for (let i = 0; i + 1 < fr.length; i++) {
    const a = fr[i] as Frame;
    const b = fr[i + 1] as Frame;
    if (a.t <= q && q <= b.t) {
      const u = b.t === a.t ? 0 : (q - a.t) / (b.t - a.t);
      const e = ease(u);
      const fa = full(a);
      const fb = full(b);
      const out = { ...DEFAULTS };
      for (const k of PROPS) out[k] = fa[k] + (fb[k] - fa[k]) * e;
      return out;
    }
  }
  const last = fr.at(-1);
  return last ? full(last) : { ...DEFAULTS };
}

const isTrick = (name: string): name is TrickName => Object.hasOwn(faceSpec.tricks, name);

/** A trick's frames; a trick with `same` borrows that trick's frames. */
export function framesFor(name: string): readonly Frame[] {
  if (!isTrick(name)) throw new Error(`unknown trick: ${name}`);
  const t = faceSpec.tricks[name];
  return (t.same ? faceSpec.tricks[t.same].frames : t.frames) ?? [];
}

/** motionModel.compose: translate(pivot) · translate(tx,ty) · rotate · scale · translate(-pivot). */
export function composeTransform(t: Transform, pivot: Pair): string {
  const [px, py] = pivot;
  return `translate(${String(px)}px, ${String(py)}px) translate(${String(t.tx)}px, ${String(t.ty)}px) rotate(${String(t.rot)}deg) scale(${String(t.sx)}, ${String(t.sy)}) translate(${String(-px)}px, ${String(-py)}px)`;
}

export const easing = (c: Curve) => cssCurve(c);

export type FaceKeyframe = Keyframe & { offset: number; transform: string; easing: string };

/** Web Animations keyframes for a trick (default) or a state loop. */
export function keyframesFor(name: string, kind: "trick" | "loop" = "trick"): FaceKeyframe[] {
  let frames: readonly Frame[];
  let curve: Curve;
  let pivot: Pair = faceSpec.layers.pivot;
  if (kind === "loop") {
    const loop = faceSpec.stateLoops[name as StateName] as (typeof faceSpec.stateLoops)[StateName] | undefined;
    if (!loop) throw new Error(`unknown loop: ${name}`);
    frames = loop.frames;
    curve = loop.curve;
  } else {
    frames = framesFor(name);
    const t = faceSpec.tricks[name as TrickName];
    curve = t.curve;
    pivot = t.pivot ?? pivot;
  }
  const ease = easing(curve);
  return sorted(frames).map((f) => ({ offset: f.t, transform: composeTransform(full(f), pivot), easing: ease }));
}

/** expressions.pick, first match wins. */
export function pickExpression(state: StateName, trick?: string): Expression {
  if (trick === "love") return "love";
  if (trick === "dizzy") return "dizzy";
  if (trick === "wink") return "wink";
  if (state === "happy" || trick === "blush") return "happy";
  if (state === "sleeping") return "sleep";
  if (state === "surprised" || state === "alert" || trick === "zoom") return "wide";
  return "normal";
}

/** A body by name or alias; unknown names draw the blob. */
export function bodyShape(name: string): Body {
  const id = (faceSpec.bodyAliases[name] ?? name) as keyof typeof faceSpec.bodies;
  return Object.hasOwn(faceSpec.bodies, id) ? faceSpec.bodies[id] : faceSpec.bodies.blob;
}
