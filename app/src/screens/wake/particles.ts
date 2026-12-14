/**
 * The wake's particle burst (MOTION §2): one canvas layer, one rAF loop that stops when nothing
 * plays. The physics is a pure step, so the loop can ask `alive()` and tests can drive it.
 */
import { ms } from "../../design/motion";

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
/** Pixels per ms at the start of a particle's flight. */
const SPEED_MIN = 0.06;
const SPEED_SPAN = 0.12;
/** Speed kept per ms (a soft drag). */
const DRAG_PER_MS = 0.997;

/** PARTICLE_COUNT particles at `origin`, evenly around the circle, with a little jitter. */
export function burst(origin: { x: number; y: number }, random: () => number = Math.random): Particle[] {
  return Array.from({ length: PARTICLE_COUNT }, (_, i) => {
    const angle = ((i + random() * 0.6) / PARTICLE_COUNT) * Math.PI * 2;
    const speed = SPEED_MIN + random() * SPEED_SPAN;
    return {
      x: origin.x,
      y: origin.y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life: 1,
      size: 1.5 + random() * 2,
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
    out.push({ ...p, x: p.x + p.vx * dt, y: p.y + p.vy * dt, vx: p.vx * drag, vy: p.vy * drag, life });
  }
  return out;
}

export const alive = (ps: readonly Particle[]): boolean => ps.length > 0;
