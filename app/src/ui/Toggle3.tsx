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
  const pending = value === "pending";
  return (
    <span className={s.toggleRow}>
      <button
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
      <span id={labelId} className={s.toggleLabel}>
        {label}
      </span>
      {pending && (
        <span id={pendingId} className={s.pendingText}>
          {ui.waitingForFingerprint}
        </span>
      )}
    </span>
  );
}
