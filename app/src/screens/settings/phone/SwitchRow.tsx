/**
 * A switch with its name and hint beside it (P09). The words are the switch's label, so a press
 * on them turns it too, and its name is read from them.
 */
import { useId } from "react";
import * as c from "../connected/connected.css";
import * as s from "./phone.css";

export function SwitchRow({ name, hint, on, busy = false, onToggle }: { name: string; hint?: string | undefined; on: boolean; busy?: boolean; onToggle: () => void }) {
  const id = useId();
  const nameId = useId();
  return (
    <div className={s.toggleRow}>
      <label className={s.toggleText} htmlFor={id}>
        <span id={nameId} className={s.toggleName}>
          {name}
        </span>
        {hint && <span className={c.hint}>{hint}</span>}
      </label>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={on}
        aria-labelledby={nameId}
        aria-disabled={busy || undefined}
        className={c.switchTrack}
        onClick={() => { if (!busy) onToggle(); }}
      >
        <span className={c.switchKnob} />
      </button>
    </div>
  );
}
