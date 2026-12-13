import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { ui } from "../copy/strings";
import { ms } from "../design/motion";
import { prefersReducedMotion } from "../design/reducedMotion";
import * as s from "./ui.css";

/** The reduced-motion countdown shows tenths of a second. */
const COUNTDOWN_STEP_MS = 100;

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
  const tick = useRef<ReturnType<typeof setInterval> | null>(null);
  const [holding, setHolding] = useState(false);
  /** Ms left, shown only under reduced motion (DESIGN §7.5); null otherwise. */
  const [left, setLeft] = useState<number | null>(null);

  const stopTick = () => {
    if (tick.current) clearInterval(tick.current);
    tick.current = null;
    setLeft(null);
  };

  const cancel = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    stopTick();
    setHolding(false);
  }, []);

  const start = useCallback(() => {
    if (timer.current) return;
    setHolding(true);
    if (prefersReducedMotion()) {
      const startedAt = Date.now();
      setLeft(holdMs);
      tick.current = setInterval(() => {
        setLeft(Math.max(0, holdMs - (Date.now() - startedAt)));
      }, COUNTDOWN_STEP_MS);
    }
    timer.current = setTimeout(() => {
      timer.current = null;
      stopTick();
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
      {left !== null && <span className={s.holdCount}>{ui.holdCountdown((left / 1000).toFixed(1))}</span>}
      <span id={id} className={s.srOnly}>
        {ui.holdToConfirm}
      </span>
    </button>
  );
}
