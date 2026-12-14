/**
 * The small rules LiveBody draws by (L03): which links and pictures are safe, how a spec's sizes
 * snap to token steps, a control's options, and how an animation moves.
 */
import { vars } from "../../design/theme.css";
import type { Prim } from "./expr";

/** An https address with a host and no credentials, else undefined. */
export function safeHref(v: unknown): string | undefined {
  if (typeof v !== "string" || v.length > 1024) return undefined;
  try {
    const u = new URL(v);
    return u.protocol === "https:" && u.hostname !== "" && u.username === "" && u.password === "" ? u.href : undefined;
  } catch {
    return undefined;
  }
}

const PNG = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/;
/** A small inline PNG (Core's own limit, 24 000 chars), else undefined. */
export const safePng = (v: unknown): string | undefined => (typeof v === "string" && v.length <= 24_000 && PNG.test(v) ? v : undefined);

const STEPS = [4, 6, 8, 10, 14, 18, 22, 28, 40] as const;
const SPACE = [vars.space.s1, vars.space.s2, vars.space.s3, vars.space.s4, vars.space.s5, vars.space.s6, vars.space.s7, vars.space.s8, vars.space.s9];

/** A spec's gap or padding, snapped to the nearest space token (0 stays 0). */
export function space(v: unknown): string | undefined {
  if (typeof v !== "number" || !Number.isFinite(v)) return undefined;
  if (v <= 0) return "0";
  let best = 0;
  STEPS.forEach((s, i) => { if (Math.abs(s - v) < Math.abs((STEPS[best] ?? 0) - v)) best = i; });
  return SPACE[best];
}

/** A spec's corner radius, snapped to r1 / r2 / r3 / card. */
export function radius(v: unknown): string | undefined {
  if (typeof v !== "number" || !Number.isFinite(v)) return undefined;
  if (v <= 0) return "0";
  if (v < 12) return vars.radius.r1;
  if (v < 16) return vars.radius.r2;
  if (v < 20) return vars.radius.r3;
  return vars.radius.card;
}

export type TextSize = "small" | "body" | "big" | "title" | "display";
/** A spec's text size, snapped to the type scale. */
export function textSize(v: unknown): TextSize {
  if (typeof v !== "number" || !Number.isFinite(v)) return "body";
  if (v < 14) return "small";
  if (v < 17) return "body";
  if (v < 21) return "big";
  if (v < 30) return "title";
  return "display";
}

export interface Option { label: string; value: Prim; }
/** Options as strings or `{label, value}`, at most 24. */
export function options(v: unknown): Option[] {
  if (!Array.isArray(v)) return [];
  const out: Option[] = [];
  for (const o of v.slice(0, 24)) {
    if (typeof o === "string") out.push({ label: o, value: o });
    else if (typeof o === "object" && o !== null && typeof (o as { label?: unknown }).label === "string") {
      const val = (o as { value?: unknown }).value;
      if (val === null || typeof val === "string" || typeof val === "boolean" || (typeof val === "number" && Number.isFinite(val))) out.push({ label: (o as { label: string }).label, value: val });
    }
  }
  return out;
}

/** The chart colours when a series names none: the bot palette, in order. */
export const SERIES = [vars.bot[1], vars.bot[0], vars.bot[2], vars.bot[3], vars.bot[4], vars.bot[5]] as const;

const COLOR = /^(#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8}))$/;
/** A mark's colour from the spec (hex only), else the fallback. */
export const markColor = (v: unknown, fallback: string): string => (typeof v === "string" && COLOR.test(v) ? v : fallback);

export interface Anim { type: "pulse" | "fade" | "spin" | "float"; duration: number; loop: boolean; }
/** A node's `anim`, or undefined. */
export function anim(v: unknown): Anim | undefined {
  if (typeof v !== "object" || v === null) return undefined;
  const a = v as { type?: unknown; duration?: unknown; loop?: unknown };
  if (a.type !== "pulse" && a.type !== "fade" && a.type !== "spin" && a.type !== "float") return undefined;
  const d = typeof a.duration === "number" && a.duration >= 500 && a.duration <= 8000 ? a.duration : 2000;
  return { type: a.type, duration: d / 1000, loop: a.loop !== false };
}

/** What an animation does, for motion's `animate`. */
export function animTarget(a: Anim): Record<string, number[]> {
  switch (a.type) {
    case "pulse": return { scale: [1, 1.04, 1], opacity: [1, 0.85, 1] };
    case "fade": return { opacity: [1, 0.45, 1] };
    case "spin": return { rotate: [0, 360] };
    case "float": return { y: [0, -4, 0] };
  }
}

/** A heading's level in the page: a card's own headings sit under the card's title. */
export const headingTag = (level: unknown): "h3" | "h4" | "h5" | "h6" => {
  const n = typeof level === "number" ? level : 2;
  return n <= 1 ? "h3" : n === 2 ? "h4" : n === 3 ? "h5" : "h6";
};
