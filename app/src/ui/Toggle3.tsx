import { useId } from "react";
import { ui } from "../copy/strings";
import * as s from "./ui.css";

/** off · on · pending ("Waiting for your fingerprint", from a needs_approval reply). */
export type Toggle3Value = "off" | "on" | "pending";

export interface Toggle3Props {
  label: string;
  value: Toggle3Value;
  onChange: (next: boolean) => void;
  /** Who a pending change waits for (BRIEF §4: "Waiting for your phone" on a computer). */
  waiting?: string;
  /** A change is on its way: presses wait for it (no waiting words: Core hasn't said yet). */
  busy?: boolean;
}

export function Toggle3({ label, value, onChange, waiting = ui.waitingForFingerprint, busy = false }: Toggle3Props) {
  const labelId = useId();
  const pendingId = useId();
  const switchId = useId();
  const pending = value === "pending";
  const held = pending || busy;
  const press = () => {
    if (!held) onChange(value === "off");
  };
  return (
    <span className={s.toggleRow}>
      <button
        id={switchId}
        type="button"
        role="switch"
        className={s.toggle}
        aria-labelledby={labelId}
        aria-checked={value !== "off"}
        aria-busy={held || undefined}
        aria-disabled={held || undefined}
        aria-describedby={pending ? pendingId : undefined}
        data-state={value}
        onClick={press}
      />
      {/* The words are part of the 44 px target: a click on them clicks the switch, which takes the keyboard. */}
      <label id={labelId} htmlFor={switchId} className={s.toggleLabel} data-held={held || undefined}>
        {label}
      </label>
      {pending && (
        <span id={pendingId} className={s.pendingText}>
          <span className={s.pendingDot} aria-hidden="true" />
          {waiting}
        </span>
      )}
    </span>
  );
}
