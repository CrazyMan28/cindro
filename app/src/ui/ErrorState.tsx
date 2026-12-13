import { Button } from "./Button";
import type { Action } from "./EmptyState";
import * as s from "./ui.css";

export interface ErrorStateProps {
  /** What happened, in plain words. */
  what: string;
  /** Why it happened. */
  why: string;
  /** The one fix. */
  action: Action;
}

export function ErrorState({ what, why, action }: ErrorStateProps) {
  return (
    <section className={s.state} role="alert">
      <h2 className={s.stateTitle}>{what}</h2>
      <p className={s.stateBody}>{why}</p>
      <Button variant="primary" onClick={action.onClick}>
        {action.label}
      </Button>
    </section>
  );
}
