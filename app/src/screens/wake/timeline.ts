/**
 * The wake's timeline (S01, BRIEF §6.1, MOTION §3.1, FEATURES P.boot-sequence). Pure: the beats
 * and their start times come from the `wake*` motion tokens; the lines come only from what
 * `status.get{boot:true}` returned, so nothing is invented and a late or failed call shows none.
 */
import { wake as copy, shell } from "../../copy/strings";
import { ms } from "../../design/motion";
import { tokens } from "../../design/tokens";

export type Beat = "dot" | "breathe" | "swell" | "eyes" | "blink" | "burst" | "name" | "lines" | "glide" | "done" | "fade";
export interface BeatAt {
  beat: Beat;
  at: number;
}

/** FEATURES P.boot-sequence: a 2–4 s wake. */
export const WAKE_MIN_MS = 2000;
export const WAKE_MAX_MS = 4000;

export function wakeBeats(reduced: boolean): BeatAt[] {
  if (reduced) return [{ beat: "fade", at: 0 }, { beat: "done", at: ms("wakeFade") }];
  const breath = ms("wakeBreath");
  const eyes = 2 * breath + ms("wakeSwell");
  const blink = eyes + ms("wakeEyes");
  const name = blink + ms("wakeBlink");
  const lines = name + ms("wakeName");
  const glide = lines + ms("wakeLines");
  return [
    { beat: "dot", at: 0 },
    { beat: "breathe", at: 0 },
    { beat: "breathe", at: breath },
    { beat: "swell", at: 2 * breath },
    { beat: "eyes", at: eyes },
    { beat: "blink", at: blink },
    { beat: "burst", at: blink },
    { beat: "name", at: name },
    { beat: "lines", at: lines },
    { beat: "glide", at: glide },
    { beat: "done", at: glide + ms("wakeGlide") },
  ];
}

/** When the skip hint fades in: once the face has swelled (never over the first point of light). */
export function hintAt(beats: readonly BeatAt[]): number {
  const swell = beats.find((b) => b.beat === "swell");
  return swell ? swell.at + ms("wakeSwell") : 0;
}

/**
 * The reduced-motion wake's end: one fade, held long enough to read Core's lines when they came
 * (DESIGN §6.1 "a 300 ms fade with plain text lines"), never past `wakeReducedCap`.
 */
export function reducedDoneAt(linesAt: number | undefined): number {
  if (linesAt === undefined) return ms("wakeFade");
  return Math.min(ms("wakeReducedCap"), Math.max(ms("wakeFade"), linesAt + ms("wakeReducedRead")));
}

/**
 * The beat playing at `t`: the last one that started before it. At 0 (and before) it is the
 * first beat, so beats that share a start time play in their listed order.
 */
export function beatAt(beats: readonly BeatAt[], t: number): Beat {
  let current: Beat = beats[0]?.beat ?? "done";
  for (const b of beats) if (b.at < t) current = b.beat;
  return current;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const count = (v: unknown): number => (typeof v === "number" && Number.isInteger(v) && v > 0 ? v : 0);

/** Plain lines from Core's boot reply; zeros, missing and malformed fields say nothing. */
export function bootLines(boot: unknown): string[] {
  if (!isRecord(boot)) return [];
  const lines: string[] = [];
  const awake = count(boot.bots_awake);
  if (awake) lines.push(copy.botsAwake(awake));
  const devices = Array.isArray(boot.devices) ? boot.devices : [];
  const online = devices.filter((d) => isRecord(d) && d.online === true).length;
  if (online) lines.push(copy.devicesOnline(online));
  const needs = count(boot.needs_you);
  if (needs) lines.push(copy.needsYou(needs));
  return lines;
}

export interface WakeFace {
  name: string;
  body: string;
  color: string;
}

/** The executive's face from the boot reply (Core sends `{body, colour, state}`), else Cindro's. */
export function wakeFace(boot: unknown): WakeFace {
  const fallback: WakeFace = { name: shell.cindro, body: "blob", color: tokens.botPalette[0] };
  if (!isRecord(boot) || !isRecord(boot.executive)) return fallback;
  const exec = boot.executive;
  const face = isRecord(exec.face) ? exec.face : {};
  const str = (v: unknown, d: string) => (typeof v === "string" && v.length > 0 ? v : d);
  return { name: str(exec.name, fallback.name), body: str(face.body, fallback.body), color: str(face.colour, fallback.color) };
}

export interface WakeLine {
  text: string;
  /** Amber: no Cindro Core answered here, so Connect comes next (DESIGN §6.1). */
  tone: "plain" | "amber";
}

/** The boot lines, plus the amber "No Cindro Core on this computer yet" when nothing answered. */
export function wakeLines(boot: unknown, noCore: boolean): WakeLine[] {
  const lines: WakeLine[] = bootLines(boot).map((text) => ({ text, tone: "plain" }));
  if (noCore) lines.push({ text: copy.noCore, tone: "amber" });
  return lines;
}
