import { ui } from "../copy/strings";
import { Button } from "./Button";
import type { Action } from "./EmptyState";
import * as s from "./ui.css";

export interface LaneStep {
  id: string;
  label: string;
  state: "done" | "current" | "next";
  fix?: Action;
}

const glyphs = { done: "✓", current: "●", next: "" } as const;
const words = { done: ui.stepDone, current: ui.stepNow, next: ui.stepNext } as const;

/** A checklist strip on multi-step cards; each step can carry an in-place fix. */
export function NextLane({ label, steps }: { label: string; steps: LaneStep[] }) {
  return (
    <ol className={s.lane} aria-label={label}>
      {steps.map((step) => (
        <li
          key={step.id}
          className={s.laneItem}
          data-state={step.state}
          aria-current={step.state === "current" ? "step" : undefined}
        >
          <span className={step.state === "next" ? s.glyphRing : s.glyph} aria-hidden="true">
            {glyphs[step.state]}
          </span>
          <span>
            <span className={s.srOnly}>{words[step.state]}: </span>
            {step.label}
          </span>
          {step.fix && (
            <Button variant="quiet" onClick={step.fix.onClick}>
              {step.fix.label}
            </Button>
          )}
        </li>
      ))}
    </ol>
  );
}
