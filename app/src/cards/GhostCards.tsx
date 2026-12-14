/**
 * Ghost cards (S06): the dashed outline of a card that is on its way. An action awaiting
 * approval shows before its approval arrives; a job that needs input shows before its question
 * does. Each fills in place (same slot) when the real one comes.
 */
import type { ReactNode } from "react";
import { cards } from "../copy/strings";
import * as s from "./cards.css";

function Bars() {
  return (
    <span className={s.ghostBars} aria-hidden="true">
      <span className={s.ghostBar} />
      <span className={s.ghostBarShort} />
    </span>
  );
}

export function GhostApprovalCard({ botName, label, face }: { botName: string; label: string; face?: ReactNode }) {
  const name = `${botName} ${cards.approval.needsOk}`;
  return (
    <article className={s.approval} aria-label={name} aria-busy="true">
      <header className={s.askHead}>
        {face}
        <span className={s.askWho}>{name}</span>
      </header>
      {label && <p className={s.askQuestion}>{label}</p>}
      <p className={s.ghostLine}>{cards.approval.ghost}</p>
      <Bars />
    </article>
  );
}

export function GhostQuestionCard({ botName, title, face }: { botName: string; title: string; face?: ReactNode }) {
  return (
    <article className={s.question} aria-label={cards.question.asks(botName)} aria-busy="true">
      <header className={s.askHead}>
        {face}
        <span className={s.askWho}>{cards.question.asks(botName)}</span>
      </header>
      {title && <p className={s.askFrom}>{cards.question.fromTask(botName, title)}</p>}
      <p className={s.ghostLine}>{cards.question.ghost}</p>
      <Bars />
    </article>
  );
}
