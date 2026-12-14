/**
 * A segmented choice (P01): a radio group whose chosen segment is inked. Arrow keys move the
 * choice and the focus together (one tab stop), as in WAI-ARIA's radio group. `manual` is the
 * "manual activation" variant for a choice that changes Core at once: arrows move only the focus,
 * and Enter or Space chooses (P02 review), so hearing the options never sends a change.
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
  /** Arrows move the focus only; Enter or Space chooses. */
  manual?: boolean;
  /** A change is on its way: nothing can be chosen. */
  disabled?: boolean;
  /** A choice waiting for your OK: marked, never checked. */
  pending?: T | undefined;
}

export function Segmented<T extends string>({ label, options, value, onChange, manual = false, disabled = false, pending }: SegmentedProps<T>) {
  const current = Math.max(
    0,
    options.findIndex((o) => o.id === value),
  );
  const pick = (o: (typeof options)[number]) => {
    if (!disabled && o.id !== value) onChange(o.id);
  };
  const move = (from: number, by: number, el: HTMLElement) => {
    const i = (from + by + options.length) % options.length;
    const o = options[i];
    if (!o) return;
    if (!manual) pick(o);
    (el.parentElement?.children[i] as HTMLElement | undefined)?.focus();
  };
  const onKey = (i: number) => (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      e.preventDefault();
      move(i, 1, e.currentTarget);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      e.preventDefault();
      move(i, -1, e.currentTarget);
    } else if (manual && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      const o = options[i];
      if (o) pick(o);
    }
  };
  return (
    <div role="radiogroup" aria-label={label} className={s.track}>
      {options.map((o, i) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={o.id === value}
          data-pending={o.id === pending && o.id !== value ? "true" : undefined}
          tabIndex={i === current ? 0 : -1}
          disabled={disabled}
          className={s.seg}
          onClick={() => { pick(o); }}
          onKeyDown={onKey(i)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
