/**
 * A segmented choice (P01): a radio group whose chosen segment is raised. Arrow keys move the
 * choice and the focus together (one tab stop), as in WAI-ARIA's radio group.
 */
import type { KeyboardEvent } from "react";
import * as s from "./segmented.css";

export interface SegmentOption<T extends string> {
  id: T;
  label: string;
}

export interface SegmentedProps<T extends string> {
  label: string;
  options: readonly SegmentOption<T>[];
  /** Undefined while Core hasn't said: nothing is chosen. */
  value: T | undefined;
  onChange: (id: T) => void;
  /** Fill the row, the options sharing it evenly (a long choice that would otherwise wrap). */
  fill?: boolean;
}

export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  fill = false,
}: SegmentedProps<T>) {
  const current = Math.max(
    0,
    options.findIndex((o) => o.id === value),
  );
  const move = (from: number, by: number, el: HTMLElement) => {
    const i = (from + by + options.length) % options.length;
    const o = options[i];
    if (!o) return;
    onChange(o.id);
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
    <div role="radiogroup" aria-label={label} className={s.track} data-fill={fill ? "true" : undefined}>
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
