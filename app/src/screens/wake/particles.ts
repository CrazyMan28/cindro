/**
 * The wake's particle burst (MOTION §2): one canvas layer, one rAF loop that stops when nothing
 * plays. The physics is a pure step, so the loop can ask `alive()` and tests can drive it.
 */
import { ms } from "../../design/motion";
import { tokens } from "../../design/tokens";

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** 1 at birth, 0 at death. */
  life: number;
  size: number;
}

export const PARTICLE_COUNT = 24;
/**
 * Pixels per ms at the start of a particle's flight. From the face's rim, with the drag below,
 * a particle travels about 70–160 px over its life: well clear of the 160 px face.
 */
const SPEED_MIN = 0.3;
const SPEED_SPAN = 0.35;
/** Speed kept per ms (a soft drag). */
const DRAG_PER_MS = 0.996;
/** A small upward pull, in px/ms², so the burst rises like embers. */
const LIFT_PER_MS2 = 0.00004;
const SIZE_MIN = 2;
const SIZE_SPAN = 2.5;

/**
 * PARTICLE_COUNT particles evenly around `origin` with a little jitter, each starting `rim` px
 * out (on the face's edge) and flying straight out from there.
 */
export function burst(origin: { x: number; y: number }, random: () => number = Math.random, rim = 0): Particle[] {
  return Array.from({ length: PARTICLE_COUNT }, (_, i) => {
    const angle = ((i + random() * 0.6) / PARTICLE_COUNT) * Math.PI * 2;
    const speed = SPEED_MIN + random() * SPEED_SPAN;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    return {
      x: origin.x + dx * rim,
      y: origin.y + dy * rim,
      vx: dx * speed,
      vy: dy * speed,
      life: 1,
      size: SIZE_MIN + random() * SIZE_SPAN,
    };
  });
}

/** Advances every particle by `dt` ms; the dead are dropped. Every particle dies within `wakeParticles`. */
export function step(ps: readonly Particle[], dt: number): Particle[] {
  if (dt <= 0) return [...ps];
  const fade = dt / ms("wakeParticles");
  const drag = DRAG_PER_MS ** dt;
  const out: Particle[] = [];
  for (const p of ps) {
    const life = p.life - fade;
    if (life <= 0) continue;
    out.push({ ...p, x: p.x + p.vx * dt, y: p.y + p.vy * dt, vx: p.vx * drag, vy: p.vy * drag - LIFT_PER_MS2 * dt, life });
  }
  return out;
}

export const alive = (ps: readonly Particle[]): boolean => ps.length > 0;

/**
 * The glow behind the face (MOTION §2: on the same canvas): it swells to its peak over the first
 * quarter of the burst, then settles to its resting glow by the burst's end, and holds there.
 */
export function glowAt(t: number): number {
  const total = ms("wakeParticles");
  const peakAt = total / 4;
  const { wakeGlowPeak: peak, wakeGlowRest: rest } = tokens.opacity;
  if (t <= 0) return 0;
  if (t < peakAt) return peak * Math.sin(((t / peakAt) * Math.PI) / 2);
  if (t >= total) return rest;
  const k = (t - peakAt) / (total - peakAt);
  return peak + (rest - peak) * (1 - (1 - k) * (1 - k));
}

export const glowSettled = (t: number): boolean => t >= ms("wakeParticles");
