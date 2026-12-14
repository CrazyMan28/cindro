import type { ReactNode } from "react";
import { Button } from "./Button";
import * as s from "./ui.css";

/** Every empty or error state carries one action in place (DESIGN.md rule 4). */
export interface Action {
  label: string;
  onClick: () => void;
}

export interface EmptyStateProps {
  title: string;
  body?: string;
  action: Action;
  /**
   * One calm line inside a card that already has a heading (Home's parts, the rail): the words,
   * then the action as a quiet button. `lead` goes before the words (a small mark).
   */
  inline?: boolean;
  lead?: ReactNode;
}

export function EmptyState({ title, body, action, inline = false, lead }: EmptyStateProps) {
  if (inline) {
    return (
      <div className={s.stateInline}>
        <p className={s.stateInlineText}>
          {lead}
          <span>{title}</span>
        </p>
        <Button variant="quiet" className={s.stateInlineAction} onClick={action.onClick}>
          {action.label}
        </Button>
      </div>
    );
  }
  return (
    <section className={s.state}>
      <h2 className={s.stateTitle}>{title}</h2>
      {body && <p className={s.stateBody}>{body}</p>}
      <Button variant="primary" onClick={action.onClick}>
        {action.label}
      </Button>
    </section>
  );
}
