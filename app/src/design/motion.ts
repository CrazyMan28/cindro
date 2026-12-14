/**
 * Motion values for `motion/react` (MOTION.md §2). Components never hold raw durations,
 * curves or springs; they use these names: tap, fade, card, big, land, and stagger().
 * Timers that are not motion (a debounce, a native push) use wait() over the timing tokens.
 */
import { type DurationToken, type SpringToken, type TimingToken, tokens } from "./tokens";

type Curve = readonly [number, number, number, number];
type Motion = typeof tokens.motion;

/** Exactly the durations tokens.json names, in ms. Counts and scales (staggerMax, pressScale) are not here. */
export const durations = Object.fromEntries(tokens.durations.map((k) => [k, tokens.motion[k]])) as {
  readonly [K in DurationToken]: Motion[K];
};

export const ms = (name: DurationToken): number => durations[name];
export const seconds = (name: DurationToken): number => durations[name] / 1000;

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
  /** Exits: fade only, about 2/3 of an enter (DESIGN §7.3). */
  exit: { duration: seconds("exit"), ease: curve(tokens.motion.soft) },
  /** The needs-you glow settling out once the wait is handled (MOTION §3.8). */
  settle: { duration: seconds("glowSettle"), ease: curve(tokens.motion.soft) },
} as const satisfies Record<string, Transition>;

/** DESIGN 7.3's enter: an element arrives from a little below and a little small (y +12, scale .98). */
export const enter = { opacity: 0, y: tokens.motion.enterY, scale: tokens.motion.enterScale } as const;

/** A layer that grows from the control that opened it starts at this scale (MOTION §3.6). */
export const growFrom = { opacity: 0, scale: tokens.motion.growFrom } as const;

/** Delay for the i-th item of a list on first appearance: 40 ms each for the first 8 items; the rest arrive with the 8th. */
export const stagger = (i: number): number =>
  (Math.min(Math.max(i, 0), tokens.motion.staggerMax - 1) * ms("stagger")) / 1000;

/** Reduced motion turns every move into a fade. The caller passes the current preference. */
export const reduced = (t: Transition, prefersReduced: boolean): Transition => (prefersReduced ? motion.fade : t);

/** A non-motion delay in ms, for setTimeout: debounce, nativePush, clockHidden, stillWorking. */
export const wait = (name: TimingToken): number => tokens.timing[name];
