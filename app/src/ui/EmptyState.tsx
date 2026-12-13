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
}

export function EmptyState({ title, body, action }: EmptyStateProps) {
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
