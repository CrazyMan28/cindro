/**
 * A question from a bot (S06): up to four options and your own words. It waits for
 * `question.resolved` (nothing optimistic); the first answer wins. Pure: props in, handler out.
 */
import { type ReactNode, useId, useState } from "react";
import { cards } from "../copy/strings";
import { ANSWER_MAX } from "../protocol/contractA/methods/approvals";
import type { Question } from "../store/ingest";
import * as s from "./cards.css";

const t = cards.question;
/** Core's question tool offers at most four options. */
const MAX_OPTIONS = 4;
/** Past this many characters an option gets a line of its own. */
const LONG_OPTION = 24;

export function QuestionCard({ question, botName, busy, failed = false, onAnswer, face }: { question: Question; botName: string; busy: boolean; failed?: boolean; onAnswer: (answer: string) => void; face?: ReactNode }) {
  const [text, setText] = useState("");
  const id = useId();
  const typed = text.trim();
  const canSend = !busy && typed.length > 0 && typed.length <= ANSWER_MAX;
  const taskTitle = question.job_id ? question.title : undefined;
  const options = question.options.slice(0, MAX_OPTIONS);
  const long = options.some((o) => o.length > LONG_OPTION);
  return (
    <article className={s.question} aria-label={t.asks(botName)}>
      <header className={s.askHead}>
        {face}
        <span className={s.askWho}>{t.asks(botName)}</span>
      </header>
      {taskTitle && <p className={s.askFrom}>{t.fromTask(botName, taskTitle)}</p>}
      <p className={s.askQuestion}>{question.question}</p>
      {options.length > 0 && (
        <div className={s.options} data-long={long ? "" : undefined}>
          {options.map((o) => (
            <button key={o} type="button" className={s.option} disabled={busy} onClick={() => { onAnswer(o); }}>{o}</button>
          ))}
        </div>
      )}
      <form
        className={s.answerRow}
        onSubmit={(e) => {
          e.preventDefault();
          if (canSend) onAnswer(typed);
        }}
      >
        <label htmlFor={id} className={s.visuallyHidden}>{t.answer}</label>
        <input id={id} className={s.answer} value={text} placeholder={t.answer} disabled={busy} onChange={(e) => { setText(e.target.value); }} />
        <button type="submit" className={s.approve} disabled={!canSend}>{t.send}</button>
      </form>
      {failed && <p role="alert" className={s.askFailed}>{cards.failed}</p>}
    </article>
  );
}
