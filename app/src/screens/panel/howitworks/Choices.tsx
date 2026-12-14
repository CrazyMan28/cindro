/**
 * A wrapping radio group of chips or swatches (P02): one tab stop. For a draft (nothing sent
 * yet) arrow keys move the choice and the focus together (WAI-ARIA radio group). `swatch` draws
 * each option as its colour, in one row that scrolls sideways on a phone.
 */
import type { CSSProperties, KeyboardEvent } from "react";
import * as s from "./howitworks.css";

export interface Choice<T extends string> {
  id: T;
  label: string;
  /** A colour swatch instead of words; the label stays the accessible name. */
  colour?: string;
}

export function Choices<T extends string>({ label, options, value, onChange }: { label: string; options: readonly Choice<T>[]; value: T | undefined; onChange: (id: T) => void }) {
  const current = Math.max(0, options.findIndex((o) => o.id === value));
  const swatches = options.some((o) => o.colour);
  const onKey = (i: number) => (e: KeyboardEvent<HTMLButtonElement>) => {
    const by = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!by) return;
    e.preventDefault();
    const n = (i + by + options.length) % options.length;
    const o = options[n];
    if (!o) return;
    onChange(o.id);
    (e.currentTarget.parentElement?.children[n] as HTMLElement | undefined)?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} className={swatches ? s.swatches : s.choices}>
      {options.map((o, i) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={o.id === value}
          aria-label={o.colour ? o.label : undefined}
          tabIndex={i === current ? 0 : -1}
          className={o.colour ? s.swatch : s.choice}
          style={o.colour ? ({ background: o.colour } satisfies CSSProperties) : undefined}
          onClick={() => { onChange(o.id); }}
          onKeyDown={onKey(i)}
        >
          {o.colour ? null : o.label}
        </button>
      ))}
    </div>
  );
}
