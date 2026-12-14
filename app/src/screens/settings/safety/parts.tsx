/**
 * Safety's shared pieces (P06): a section that opens short (one line and Open; Esc closes it and
 * puts focus back on Open; it opens and closes with motion, a fade when motion is reduced), a
 * vertical step ladder (a radio group: arrows move the choice, nothing is saved until you say
 * so), chips for a few unordered choices, and the line that says how a change went, with Ask
 * again when the ask was withdrawn or ran out. A small form inside a section is a group named by
 * its title, P03's shape (P07's vault and hooks forms).
 */
import { AnimatePresence, motion as m } from "motion/react";
import { type KeyboardEvent, type ReactNode, useId, useRef } from "react";
import { connected as common, safety as copy } from "../../../copy/strings";
import { motion } from "../../../design/motion";
import { prefersReducedMotion } from "../../../design/reducedMotion";
import { tokens } from "../../../design/tokens";
import { type Outcome, outcomeWords } from "../../../services/safety";
import * as c from "../connected/connected.css";
import * as d from "../devices/devices.css";
import { Section } from "../you/Section";
import * as s from "./safety.css";

/** A fold enters from just above and leaves a little way up; with reduced motion it only fades. */
const FROM = { opacity: 0, y: -tokens.space.s3 };
const GONE = { opacity: 0, y: -tokens.space.s1 };
const SHOWN = { opacity: 1, y: 0 };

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
  const toggle = useRef<HTMLButtonElement>(null);
  const reduced = prefersReducedMotion();
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Escape" || !open) return;
    // Esc closes the top layer: this section, not the sheet it is in.
    e.stopPropagation();
    onToggle();
    toggle.current?.focus();
  };
  return (
    <Section row={row} title={title} loading={line === undefined} onRetry={onRetry} lines={1}>
      <div className={d.summary}>
        <p className={d.summaryText}>{line}</p>
        <button
          ref={toggle}
          type="button"
          className={c.small}
          aria-expanded={open}
          aria-label={open ? common.closeThing(title) : common.openThing(title)}
          onClick={onToggle}
        >
          {open ? common.close : common.open}
        </button>
      </div>
      <AnimatePresence initial={false}>
        {open && line !== undefined && (
          <m.div
            key="fold"
            className={s.fold}
            initial={reduced ? { opacity: 0 } : FROM}
            animate={SHOWN}
            exit={reduced ? { opacity: 0 } : GONE}
            transition={reduced ? motion.fade : motion.card}
            onKeyDown={onKeyDown}
          >
            {children}
          </m.div>
        )}
      </AnimatePresence>
    </Section>
  );
}

export interface Step<T extends string> {
  id: T;
  label: string;
}

/** A ladder of choices, least to most; the rungs fill up to the chosen one. */
export function Steps<T extends string>({ label, steps, value, onChange, disabled }: { label: string; steps: readonly Step<T>[]; value: T | undefined; onChange: (id: T) => void; disabled?: boolean }) {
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
    if (disabled) return;
    if (e.key === "ArrowDown" || e.key === "ArrowRight") {
      e.preventDefault();
      move(i, 1, e.currentTarget);
    } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
      e.preventDefault();
      move(i, -1, e.currentTarget);
    }
  };
  return (
    <div role="radiogroup" aria-label={label} aria-disabled={disabled || undefined} className={s.steps}>
      {steps.map((x, i) => (
        <button
          key={x.id}
          type="button"
          role="radio"
          aria-checked={x.id === value}
          aria-disabled={disabled || undefined}
          tabIndex={i === current ? 0 : -1}
          className={s.step}
          onClick={() => { if (!disabled && x.id !== value) onChange(x.id); }}
          onKeyDown={onKey(i)}
        >
          <span className={s.rung} data-on={chosen >= 0 && i <= chosen} aria-hidden="true" />
          {x.label}
        </button>
      ))}
    </div>
  );
}

export interface Chip<T extends string> {
  id: T;
  label: string;
  /** A small dot in this tone before the words. */
  tone?: "red" | "terra" | "green";
}

/** One of a few unordered choices (a radio group of chips): arrows move the choice and the focus. */
export function Chips<T extends string>({ label, chips, value, onChange, disabled }: { label: string; chips: readonly Chip<T>[]; value: T | undefined; onChange: (id: T) => void; disabled?: boolean }) {
  const current = Math.max(0, chips.findIndex((x) => x.id === value));
  const onKey = (i: number) => (e: KeyboardEvent<HTMLButtonElement>) => {
    const by = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!by || disabled) return;
    e.preventDefault();
    const n = (i + by + chips.length) % chips.length;
    const next = chips[n];
    if (!next) return;
    onChange(next.id);
    (e.currentTarget.parentElement?.children[n] as HTMLElement | undefined)?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} aria-disabled={disabled || undefined} className={s.chips}>
      {chips.map((x, i) => (
        <button
          key={x.id}
          type="button"
          role="radio"
          aria-checked={x.id === value}
          aria-disabled={disabled || undefined}
          tabIndex={i === current ? 0 : -1}
          className={s.chip}
          onClick={() => { if (!disabled && x.id !== value) onChange(x.id); }}
          onKeyDown={onKey(i)}
        >
          {x.tone && <span className={s.chipDot} data-tone={x.tone} aria-hidden="true" />}
          {x.label}
        </button>
      ))}
    </div>
  );
}

/** A new line lands where it is; with reduced motion it only fades in. */
const LANDS = { opacity: 0, y: tokens.space.s1 };
const FADES = { opacity: 0 };
const LANDED = { opacity: 1, y: 0 };

/**
 * How the last change went; Ask again after a withdrawn or expired ask. A change waiting for your
 * OK is a terra pill that says where to give it; each new outcome lands in place of the last.
 * `canAgain` is false for a secure change (P07): its secret is gone, so it can't be asked again.
 */
export function Said({ outcome, onAgain, savedWords, canAgain = true }: { outcome: Outcome; onAgain: () => void; savedWords?: string | undefined; canAgain?: boolean }) {
  const words = outcome.kind === "saved" && savedWords ? savedWords : outcomeWords(outcome);
  if (!words) return null;
  const reduced = prefersReducedMotion();
  let cls = c.error;
  if (outcome.kind === "waiting") cls = s.waitingPill;
  else if (outcome.kind === "saving") cls = s.progress;
  else if (outcome.kind === "saved") cls = c.good;
  return (
    <div className={c.buttons}>
      <m.p
        key={outcome.kind}
        className={cls}
        role="status"
        data-kind={outcome.kind}
        initial={reduced ? FADES : LANDS}
        animate={LANDED}
        transition={reduced ? motion.fade : motion.land}
      >
        {outcome.kind === "waiting" ? (
          <>
            <span>{words}</span>
            <span className={s.waitingWhere}>{copy.waitingWhere}</span>
          </>
        ) : (
          words
        )}
      </m.p>
      {canAgain && (outcome.kind === "withdrawn" || outcome.kind === "ranOut") && (
        <button type="button" className={c.small} onClick={onAgain}>
          {copy.askAgain}
        </button>
      )}
    </div>
  );
}

/** A small form inside a section, P03's shape: a group named by its own title. */
export function FormGroup({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className={c.form}>
      <h5 id={id} className={c.formTitle}>{title}</h5>
      {children}
    </div>
  );
}
