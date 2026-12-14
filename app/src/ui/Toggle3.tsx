import { useId } from "react";
import { ui } from "../copy/strings";
import * as s from "./ui.css";

/** off · on · pending ("Waiting for your fingerprint", from a needs_approval reply). */
export type Toggle3Value = "off" | "on" | "pending";

export interface Toggle3Props {
  label: string;
  value: Toggle3Value;
  onChange: (next: boolean) => void;
}

export function Toggle3({ label, value, onChange }: Toggle3Props) {
  const labelId = useId();
  const pendingId = useId();
  const switchId = useId();
  const pending = value === "pending";
  return (
    <span className={s.toggleRow}>
      <button
        id={switchId}
        type="button"
        role="switch"
        className={s.toggle}
        aria-labelledby={labelId}
        aria-checked={value !== "off"}
        aria-busy={pending || undefined}
        aria-disabled={pending || undefined}
        aria-describedby={pending ? pendingId : undefined}
        data-state={value}
        onClick={() => {
          if (!pending) onChange(value === "off");
        }}
      />
      {/* The words are part of the target: a click on them flips the switch. */}
      <label id={labelId} htmlFor={switchId} className={s.toggleLabel}>
        {label}
      </label>
      {pending && (
        <span id={pendingId} className={s.pendingText}>
          {ui.waitingForFingerprint}
        </span>
      )}
    </span>
  );
}
