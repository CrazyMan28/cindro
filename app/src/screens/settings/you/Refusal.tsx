/** A refusal right under what failed (P01 review): Core's words in plain terms, and one next step. */
import { you as t } from "../../../copy/strings";
import * as s from "./you.css";

export function Refusal({ text, onRetry }: { text: string; onRetry?: (() => void) | undefined }) {
  return (
    <div className={s.refusal} role="status">
      <p className={s.refusalText}>{text}</p>
      {onRetry && (
        <button type="button" className={s.small} onClick={onRetry}>
          {t.tryAgain}
        </button>
      )}
    </div>
  );
}
