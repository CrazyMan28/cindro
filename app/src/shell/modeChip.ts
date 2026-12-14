/**
 * The mode chip's words (S01, FEATURES A.modes) from Core's `mode.get_active` / `mode.changed`
 * shape `{mode, label?, source, reason, until, next_transition, next_mode}`. Pure.
 */
import { shell } from "../copy/strings";

export interface ActiveMode {
  mode?: unknown;
  label?: unknown;
  until?: unknown;
}

const HOUR = 3_600_000;
const MINUTE = 60_000;

export function modeLabel(m: ActiveMode | undefined): string | null {
  if (!m || typeof m.mode !== "string" || m.mode === "" || m.mode === "normal") return null;
  if (typeof m.label === "string" && m.label.length > 0) return m.label;
  return m.mode.charAt(0).toUpperCase() + m.mode.slice(1);
}

/** Null when hidden (normal or nothing said); a countdown in the last hour, else the end time. */
export function modeChipText(m: ActiveMode | undefined, now: number, time: Intl.DateTimeFormat): string | null {
  const label = modeLabel(m);
  if (label === null) return null;
  const until = typeof m?.until === "number" ? m.until : 0;
  const left = until - now;
  if (until <= 0 || left <= 0) return label;
  if (left <= HOUR) return shell.modeMinutesLeft(label, Math.max(1, Math.ceil(left / MINUTE)));
  return shell.modeUntil(label, time.format(until));
}
