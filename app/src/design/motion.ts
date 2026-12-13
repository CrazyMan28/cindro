/**
 * Motion values for `motion/react`, all from design/tokens.json (DESIGN.md §7).
 * Components never hold raw durations or curves; they use these.
 */
import { type MotionToken, type SpringToken, tokens } from "./tokens";

type NumericMotion = { [K in MotionToken]: (typeof tokens.motion)[K] extends number ? K : never }[MotionToken];
type Curve = readonly [number, number, number, number];

export const durations = Object.fromEntries(
  Object.entries(tokens.motion).filter(([, v]) => typeof v === "number"),
) as { readonly [K in NumericMotion]: (typeof tokens.motion)[K] };

export const ms = (name: NumericMotion): number => durations[name];
export const seconds = (name: NumericMotion): number => durations[name] / 1000;

export const ease = {
  ease: tokens.motion.ease as unknown as Curve,
  spring: tokens.motion.spring as unknown as Curve,
  soft: tokens.motion.soft as unknown as Curve,
};

export interface SpringTransition {
  type: "spring";
  stiffness: number;
  damping: number;
  mass: number;
}

export const springs = Object.fromEntries(
  Object.entries(tokens.springs).map(([k, v]) => [k, { type: "spring", ...v }]),
) as { readonly [K in SpringToken]: SpringTransition };

/** Enter: opacity 0→1, y +12→0, scale .98→1 with `ease`, at the element class's duration. */
export const enter = (name: NumericMotion) => ({ duration: seconds(name), ease: ease.ease });

/** Exit: fade only, 150 ms, `soft`. */
export const exit = () => ({ duration: seconds("fast"), ease: ease.soft });
