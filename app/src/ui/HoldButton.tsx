import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { ui } from "../copy/strings";
import { ms } from "../design/motion";
import * as s from "./ui.css";

export interface HoldButtonProps {
  onHold: () => void;
  /** Defaults to the `hold` token (600 ms). */
  holdMs?: number;
  children: ReactNode;
}

/** Commits only after a full press-and-hold; releasing early cancels. A ring fills meanwhile. */
export function HoldButton({ onHold, holdMs = ms("hold"), children }: HoldButtonProps) {
  const id = useId();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [holding, setHolding] = useState(false);

  const cancel = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setHolding(false);
  }, []);

  const start = useCallback(() => {
    if (timer.current) return;
    setHolding(true);
    timer.current = setTimeout(() => {
      timer.current = null;
      setHolding(false);
      onHold();
    }, holdMs);
  }, [holdMs, onHold]);

  useEffect(() => cancel, [cancel]);

  const isHoldKey = (e: KeyboardEvent) => e.key === " " || e.key === "Enter";

  return (
    <button
      type="button"
      className={s.hold}
      data-holding={holding ? "true" : "false"}
      aria-describedby={id}
      onPointerDown={start}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      onPointerCancel={cancel}
      onKeyDown={(e) => {
        if (!isHoldKey(e)) return;
        e.preventDefault();
        if (!e.repeat) start();
      }}
      onKeyUp={(e) => {
        if (isHoldKey(e)) cancel();
      }}
      onClick={(e) => { e.preventDefault(); }}
    >
      <svg className={s.holdRing} viewBox="0 0 36 36" aria-hidden="true">
        <circle className={s.holdTrack} cx="18" cy="18" r="15.9" pathLength={100} />
        <circle cx="18" cy="18" r="15.9" pathLength={100} />
      </svg>
      {children}
      <span id={id} className={s.srOnly}>
        {ui.holdToConfirm}
      </span>
    </button>
  );
}
