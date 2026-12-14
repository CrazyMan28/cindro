/**
 * Slow calls on the Connected tile (P05 DoD: "a deferred reply shows progress, never a frozen
 * button"). `Press` keeps focus while it works: it turns aria-disabled (never disabled, which
 * drops focus to the page) and says its -ing word. `Slow` is the live line under it, with the
 * seconds since it showed: "Running on pve-1 · 0:12".
 */
import { useState, type ReactNode, type Ref } from "react";
import { connected as copy } from "../../../copy/strings";
import { useLiveNow } from "../../../services/chat";
import { clock } from "../../../services/devices";
import * as c from "./connected.css";

export function Slow({ text, className = c.progress }: { text: string; className?: string }) {
  const [since] = useState(() => Date.now());
  const now = useLiveNow(true);
  const secs = Math.max(0, Math.floor((Math.max(now, since) - since) / 1000));
  return (
    <p className={className} role="status">
      {copy.slow(text, clock(secs))}
    </p>
  );
}

interface PressProps {
  className: string;
  busy: boolean;
  /** What it says while it works ("Restarting…"); its accessible name then too. */
  busyLabel: string;
  children: ReactNode;
  onPress: () => void;
  /** The full name when the visible label is short ("Restart web"). */
  label?: string | undefined;
  /** Not ready (an empty field): a real disabled, as nothing is focused on it mid-call. */
  disabled?: boolean | undefined;
  expanded?: boolean | undefined;
  type?: "button" | "submit";
  pressRef?: Ref<HTMLButtonElement> | undefined;
  autoFocus?: boolean | undefined;
}

export function Press({ className, busy, busyLabel, children, onPress, label, disabled, expanded, type = "button", pressRef, autoFocus }: PressProps) {
  return (
    <button
      ref={pressRef}
      type={type}
      className={className}
      aria-disabled={busy || undefined}
      aria-label={busy ? undefined : label}
      aria-expanded={expanded}
      disabled={!busy && disabled}
      autoFocus={autoFocus}
      onClick={(e) => {
        if (busy) {
          e.preventDefault();
          return;
        }
        if (type === "button") onPress();
      }}
    >
      {busy ? busyLabel : children}
    </button>
  );
}
