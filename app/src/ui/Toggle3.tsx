import { useId, type ReactNode } from "react";
import { ui } from "../copy/strings";
import * as s from "./ui.css";

/** off · on · pending ("Waiting for your OK", from a needs_approval reply). */
export type Toggle3Value = "off" | "on" | "pending";

export interface Toggle3Props {
  label: string;
  value: Toggle3Value;
  onChange: (next: boolean) => void;
  /** One plain line under the label: what the switch lets happen. */
  hint?: string | undefined;
  /** A line icon before the label (decorative). */
  icon?: ReactNode;
}

/**
 * The whole row is one target (a label round the switch, at least `size.control` tall), so the
 * words flip it too; the waiting words sit on their own line, so the label never wraps for them.
 */
export function Toggle3({ label, value, onChange, hint, icon }: Toggle3Props) {
  const labelId = useId();
  const hintId = useId();
  const pendingId = useId();
  const pending = value === "pending";
  const described = [hint ? hintId : "", pending ? pendingId : ""].filter(Boolean).join(" ");
  return (
    <label className={s.toggleRow} data-pending={pending || undefined}>
      <button
        type="button"
        role="switch"
        className={s.toggle}
        aria-labelledby={labelId}
        aria-checked={value !== "off"}
        aria-busy={pending || undefined}
        aria-disabled={pending || undefined}
        aria-describedby={described || undefined}
        data-state={value}
        onClick={() => {
          if (!pending) onChange(value === "off");
        }}
      />
      <span className={s.toggleText}>
        <span className={s.toggleLabel}>
          {icon && (
            <span className={s.toggleIcon} aria-hidden="true">
              {icon}
            </span>
          )}
          <span id={labelId}>{label}</span>
        </span>
        {hint && (
          <span id={hintId} className={s.toggleHint}>
            {hint}
          </span>
        )}
        {pending && (
          <span id={pendingId} className={s.pendingText}>
            {ui.waitingForOk}
          </span>
        )}
      </span>
    </label>
  );
}
