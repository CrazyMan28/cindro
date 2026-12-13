/**
 * Motion values for `motion/react` (MOTION.md §2). Components never hold raw durations,
 * curves or springs; they use these names: tap, fade, card, big, land, and stagger().
 * Timers that are not motion (a debounce, a native push) use wait() over the timing tokens.
 */
import { type MotionToken, type SpringToken, type TimingToken, tokens } from "./tokens";

type Curve = readonly [number, number, number, number];
type Motion = typeof tokens.motion;
type DurationKey = { [K in MotionToken]: Motion[K] extends number ? K : never }[MotionToken];

export const durations = Object.fromEntries(
  Object.entries(tokens.motion).filter(([, v]) => typeof v === "number"),
) as { readonly [K in DurationKey]: Motion[K] };

export const ms = (name: DurationKey): number => durations[name];
export const seconds = (name: DurationKey): number => durations[name] / 1000;

export interface SpringTransition {
  type: "spring";
  stiffness: number;
  damping: number;
  mass: number;
}
export interface TweenTransition {
  duration: number;
  ease: Curve;
}
export type Transition = SpringTransition | TweenTransition;

export const springs = Object.fromEntries(
  Object.entries(tokens.springs).map(([k, v]) => [k, { type: "spring", ...v }]),
) as { readonly [K in SpringToken]: SpringTransition };

const curve = (c: readonly number[]) => c as unknown as Curve;

/** The named moves. Interruptible by construction: motion retargets from the current velocity. */
export const motion = {
  /** Press feedback, toggles, chips. */
  tap: { duration: seconds("tap"), ease: curve(tokens.motion.out) },
  /** Everything under reduced motion; quiet cross-fades. */
  fade: { duration: seconds("fade"), ease: curve(tokens.motion.ease) },
  /** Cards enter or leave, sheets, toasts. */
  card: springs.card,
  /** Shared-element moves between places. */
  big: springs.big,
  /** Things that arrive: a pill, a born bot, a Done card. One small overshoot. */
  land: springs.land,
} as const satisfies Record<string, Transition>;

/** Delay for the i-th item of a list on first appearance: 40 ms each, capped at 8 items. */
export const stagger = (i: number): number =>
  (Math.min(Math.max(i, 0), ms("staggerMax")) * ms("stagger")) / 1000;

/** Reduced motion turns every move into a fade. Pass the current preference. */
export const reduced = (t: Transition, prefersReduced = true): Transition => (prefersReduced ? motion.fade : t);

/** A non-motion delay in ms, for setTimeout: debounce, nativePush, clockHidden, stillWorking. */
export const wait = (name: TimingToken): number => tokens.timing[name];
