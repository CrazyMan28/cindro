/**
 * Safety's shared pieces (P06): a section that opens short (one line and Open), a vertical step
 * ladder (a radio group: arrows move the choice, nothing is saved until you say so), and the line
 * that says how a change went, with Ask again when the ask was withdrawn or ran out.
 */
import type { KeyboardEvent, ReactNode } from "react";
import { connected as common, safety as copy } from "../../../copy/strings";
import { type Outcome, outcomeWords } from "../../../services/safety";
import { Skeleton } from "../../../ui/Skeleton";
import * as c from "../connected/connected.css";
import * as d from "../devices/devices.css";
import { Section } from "../you/Section";
import * as s from "./safety.css";

export function Fold({
  row,
  title,
  line,
  open,
  onToggle,
  onRetry,
  children,
}: {
  row: string;
  title: string;
  /** Undefined while Core hasn't said. */
  line: string | undefined;
  open: boolean;
  onToggle: () => void;
  onRetry: () => void;
  children: ReactNode;
}) {
  return (
    <Section row={row} title={title}>
      <Skeleton loading={line === undefined} onRetry={onRetry} lines={1}>
        <div className={d.summary}>
          <p className={d.summaryText}>{line}</p>
          <button type="button" className={c.small} aria-expanded={open} aria-label={open ? common.closeThing(title) : common.openThing(title)} onClick={onToggle}>
            {open ? common.close : common.open}
          </button>
        </div>
      </Skeleton>
      {open && line !== undefined && <div className={c.fold}>{children}</div>}
    </Section>
  );
}

export interface Step<T extends string> {
  id: T;
  label: string;
}

/** A ladder of choices, least to most; the rungs fill up to the chosen one. */
export function Steps<T extends string>({ label, steps, value, onChange }: { label: string; steps: readonly Step<T>[]; value: T | undefined; onChange: (id: T) => void }) {
  const current = Math.max(0, steps.findIndex((x) => x.id === value));
  const chosen = steps.findIndex((x) => x.id === value);
  const move = (from: number, by: number, el: HTMLElement) => {
    const i = (from + by + steps.length) % steps.length;
    const next = steps[i];
    if (!next) return;
    onChange(next.id);
    (el.parentElement?.children[i] as HTMLElement | undefined)?.focus();
  };
  const onKey = (i: number) => (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowRight") {
      e.preventDefault();
      move(i, 1, e.currentTarget);
    } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
      e.preventDefault();
      move(i, -1, e.currentTarget);
    }
  };
  return (
    <div role="radiogroup" aria-label={label} className={s.steps}>
      {steps.map((x, i) => (
        <button
          key={x.id}
          type="button"
          role="radio"
          aria-checked={x.id === value}
          tabIndex={i === current ? 0 : -1}
          className={s.step}
          onClick={() => { if (x.id !== value) onChange(x.id); }}
          onKeyDown={onKey(i)}
        >
          <span className={s.rung} data-on={chosen >= 0 && i <= chosen} aria-hidden="true" />
          {x.label}
        </button>
      ))}
    </div>
  );
}

const QUIET: ReadonlySet<Outcome["kind"]> = new Set(["saving", "waiting"]);

/** How the last change went; Ask again after a withdrawn or expired ask. */
/** `canAgain` is false for a secure change: its secret is gone, so it can't be asked again. */
export function Said({ outcome, onAgain, savedWords, canAgain = true }: { outcome: Outcome; onAgain: () => void; savedWords?: string; canAgain?: boolean }) {
  const words = outcome.kind === "saved" && savedWords ? savedWords : outcomeWords(outcome);
  if (!words) return null;
  let cls = c.error;
  // Waiting on you is terracotta, as everywhere a thing needs you.
  if (outcome.kind === "waiting") cls = c.waiting;
  else if (QUIET.has(outcome.kind)) cls = s.progress;
  else if (outcome.kind === "saved") cls = c.good;
  return (
    <div className={c.buttons}>
      <p className={cls} role="status">
        {words}
      </p>
      {canAgain && (outcome.kind === "withdrawn" || outcome.kind === "ranOut") && (
        <button type="button" className={c.small} onClick={onAgain}>
          {copy.askAgain}
        </button>
      )}
    </div>
  );
}
