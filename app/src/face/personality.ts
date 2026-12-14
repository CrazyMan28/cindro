/**
 * Personality decides motion (users never pick animations): its tempo scales every loop and
 * timer, and its tricks are what the face does when it is idle-ish. Randomness is injected so
 * tests can pin it.
 */
import { faceSpec, type Pair, type PersonalityName, type StateName, type TrickName } from "./spec";

export type Random = () => number;

export interface Personality {
  id: PersonalityName;
  tempo: number;
  tricks: readonly TrickName[];
  label: string;
}

const FALLBACK: PersonalityName = "curious";

export function personality(name: string | undefined): Personality {
  const id = name && Object.hasOwn(faceSpec.personalities, name) ? (name as PersonalityName) : FALLBACK;
  return { id, ...faceSpec.personalities[id] };
}

/** States that play idle tricks. */
export const TRICK_STATES: readonly StateName[] = faceSpec.timers.trickStates;

const between = ([lo, hi]: Pair, r: number) => lo + (hi - lo) * r;
const pick = <T>(xs: readonly T[], r: number): T => xs[Math.min(xs.length - 1, Math.floor(r * xs.length))] as T;

/** When the next idle trick plays (ms from now, tempo-scaled) and which. */
export function nextTrick(p: Personality, random: Random): { inMs: number; trick: TrickName } {
  const inMs = between(faceSpec.timers.trickMs, random()) * p.tempo;
  return { inMs, trick: pick(p.tricks, random()) };
}

export function tapTrick(random: Random): TrickName {
  return pick(faceSpec.tapTricks, random());
}

/** When the next blink comes (tempo-scaled) and whether it is a double blink. */
export function blinkPlan(p: Personality, random: Random): { inMs: number; double: boolean } {
  const inMs = between(faceSpec.timers.blinkMs, random()) * p.tempo;
  return { inMs, double: random() < faceSpec.timers.doubleBlinkChance };
}

/** When the next glance comes (tempo-scaled) and where the eyes look (viewBox units). */
export function glancePlan(p: Personality, random: Random): { inMs: number; x: number; y: number } {
  const inMs = between(faceSpec.timers.glanceMs, random()) * p.tempo;
  const [rx, ry] = faceSpec.timers.glanceRange;
  return { inMs, x: (random() * 2 - 1) * rx, y: (random() * 2 - 1) * ry };
}
