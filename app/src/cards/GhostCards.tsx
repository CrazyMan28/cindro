/**
 * Ghost cards (S06): the frame of a card that is on its way. An action awaiting approval shows
 * before its approval arrives; a job that needs input shows before its question does. Each fills
 * in place (same slot) when the real one comes.
 */
import { cards } from "../copy/strings";
import * as s from "./cards.css";

export function GhostApprovalCard({ botName, label }: { botName: string; label: string }) {
  return (
    <article className={s.approval} aria-label={cards.approval.wants(botName)} aria-busy="true">
      <header className={s.askHead}>
        <span className={s.askWho}>{cards.approval.wants(botName)}</span>
      </header>
      {label && <p className={s.askQuestion}>{label}</p>}
      <p className={s.ghostLine}>{cards.approval.ghost}</p>
    </article>
  );
}

export function GhostQuestionCard({ botName, title }: { botName: string; title: string }) {
  return (
    <article className={s.question} aria-label={cards.question.asks(botName)} aria-busy="true">
      <header className={s.askHead}>
        <span className={s.askWho}>{cards.question.asks(botName)}</span>
      </header>
      {title && <p className={s.askFrom}>{cards.question.fromTask(botName, title)}</p>}
      <p className={s.ghostLine}>{cards.approval.ghost}</p>
    </article>
  );
}
