/**
 * A segmented choice (P01): a radio group whose chosen segment is raised. Arrow keys move the
 * choice and the focus together (one tab stop), as in WAI-ARIA's radio group. With `manual`
 * (P09: phone permissions, where each choice is a held change) arrows move only the focus and
 * Space or Enter chooses.
 */
import type { KeyboardEvent } from "react";
import * as s from "./segmented.css";

export interface SegmentOption<T extends string> {
  id: T;
  label: string;
}

export interface SegmentedProps<T extends string> {
  /** The group's name; with `labelledBy` it is named by that visible element instead. */
  label: string;
  /** The id of a visible name for the group (P09). */
  labelledBy?: string | undefined;
  /** Arrows move the focus only; a press chooses (P09). */
  manual?: boolean;
  /** Fills the row: segments share it and long words wrap (P09). */
  full?: boolean;
  options: readonly SegmentOption<T>[];
  /** Undefined while Core hasn't said: nothing is chosen. */
  value: T | undefined;
  onChange: (id: T) => void;
}

export function Segmented<T extends string>({
  label,
  labelledBy,
  manual = false,
  full = false,
  options,
  value,
  onChange,
}: SegmentedProps<T>) {
  const current = Math.max(
    0,
    options.findIndex((o) => o.id === value),
  );
  const move = (from: number, by: number, el: HTMLElement) => {
    const i = (from + by + options.length) % options.length;
    const o = options[i];
    if (!o) return;
    if (!manual) onChange(o.id);
    (el.parentElement?.children[i] as HTMLElement | undefined)?.focus();
  };
  const onKey = (i: number) => (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      e.preventDefault();
      move(i, 1, e.currentTarget);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      e.preventDefault();
      move(i, -1, e.currentTarget);
    }
  };
  return (
    <div role="radiogroup" {...(labelledBy ? { "aria-labelledby": labelledBy } : { "aria-label": label })} className={full ? `${s.track} ${s.full}` : s.track}>
      {options.map((o, i) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={o.id === value}
          tabIndex={i === current ? 0 : -1}
          className={s.seg}
          onClick={() => {
            if (o.id !== value) onChange(o.id);
          }}
          onKeyDown={onKey(i)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
