/**
 * A segmented choice (P01): a radio group with one tab stop. By default the arrow keys move the
 * choice and the focus together, as in WAI-ARIA's radio group (fine for look prefs, which cost
 * nothing to change). `commit="explicit"` is for choices that change things on Core (a mode, a
 * notification level): the arrows move focus only, and Space or Enter picks. `variant="chips"`
 * lays long or many options out as separate chips that wrap cleanly instead of one pill track.
 */
import { motion as m } from "motion/react";
import { useId, useState, type FocusEvent, type KeyboardEvent } from "react";
import { motion } from "../design/motion";
import { rovingTarget } from "./roving";
import * as s from "./segmented.css";

export interface SegmentOption<T extends string> {
  id: T;
  label: string;
}

export interface SegmentedProps<T extends string> {
  /** The group's name, when no visible label names it. */
  label?: string;
  /** The id of the visible label that names the group (preferred over `label`). */
  labelledBy?: string;
  options: readonly SegmentOption<T>[];
  /** Undefined while Core hasn't said: nothing is chosen. */
  value: T | undefined;
  onChange: (id: T) => void;
  commit?: "follow" | "explicit";
  variant?: "track" | "chips";
}

export function Segmented<T extends string>({
  label,
  labelledBy,
  options,
  value,
  onChange,
  commit = "follow",
  variant = "track",
}: SegmentedProps<T>) {
  const thumbId = useId();
  const chosen = options.findIndex((o) => o.id === value);
  // Where focus is while it moves without picking (explicit); undefined when the group isn't focused.
  const [focused, setFocused] = useState<number | undefined>(undefined);
  const stop = focused ?? Math.max(0, chosen);
  const onKey = (i: number) => (e: KeyboardEvent<HTMLButtonElement>) => {
    const to = rovingTarget(e.key, i, options.length);
    if (to === undefined) return;
    e.preventDefault();
    const o = options[to];
    if (!o) return;
    setFocused(to);
    if (commit === "follow") onChange(o.id);
    (e.currentTarget.parentElement?.children[to] as HTMLElement | undefined)?.focus();
  };
  const onBlur = (e: FocusEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget)) setFocused(undefined);
  };
  return (
    <div
      role="radiogroup"
      aria-label={labelledBy ? undefined : label}
      aria-labelledby={labelledBy}
      className={variant === "chips" ? s.chips : s.track}
      onBlur={onBlur}
    >
      {options.map((o, i) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={o.id === value}
          tabIndex={i === stop ? 0 : -1}
          className={variant === "chips" ? s.chip : s.seg}
          onFocus={() => {
            setFocused(i);
          }}
          onClick={() => {
            if (o.id !== value) onChange(o.id);
          }}
          onKeyDown={onKey(i)}
        >
          {variant === "track" && i === chosen && (
            // The ink thumb slides to the chosen segment (MOTION: say where it went).
            <m.span layoutId={thumbId} className={s.thumb} transition={motion.tap} aria-hidden="true" />
          )}
          <span className={s.segText}>{o.label}</span>
        </button>
      ))}
    </div>
  );
}
