/**
 * What a phone fold says when it can't show its settings (P09), always with a next step: Set up
 * calling when calling isn't set up (on Core's computer), else Try again or Read again.
 */
import { phoneWords as copy } from "../../../copy/strings";
import { isHeld, phoneRefusal, refusalCode } from "../../../services/phone";
import * as c from "../connected/connected.css";

export function Refused({ error, onGoSetup, onRetry }: { error: unknown; onGoSetup?: (() => void) | undefined; onRetry: () => void }) {
  const toSetup = refusalCode(error) === "phone_not_configured" && onGoSetup !== undefined;
  return (
    <div className={c.fold}>
      <p className={c.hint}>{isHeld(error) ? copy.heldHint : phoneRefusal(error)}</p>
      <div className={c.buttons}>
        <button type="button" className={c.small} onClick={toSetup ? onGoSetup : onRetry}>
          {toSetup ? copy.goSetup : isHeld(error) ? copy.readAgain : copy.tryAgain}
        </button>
      </div>
    </div>
  );
}

/** No bot has a line yet: Set up calling gives each one. */
export function NoLines({ onGoSetup }: { onGoSetup?: (() => void) | undefined }) {
  return (
    <div className={c.fold}>
      <p className={c.hint}>{copy.noLines}</p>
      {onGoSetup && (
        <div className={c.buttons}>
          <button type="button" className={c.small} onClick={onGoSetup}>
            {copy.goSetup}
          </button>
        </div>
      )}
    </div>
  );
}
