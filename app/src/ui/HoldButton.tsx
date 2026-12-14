import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { ui } from "../copy/strings";
import { ms } from "../design/motion";
import { prefersReducedMotion } from "../design/reducedMotion";
import { sharedClock } from "../store/clock";
import * as s from "./ui.css";

/** The reduced-motion countdown shows tenths of a second. */
const COUNTDOWN_STEP_MS = 100;
/** Rounded to the shown tenth, so a frame that changes nothing on screen re-renders nothing. */
const toStep = (msLeft: number) => Math.round(msLeft / COUNTDOWN_STEP_MS) * COUNTDOWN_STEP_MS;

export interface HoldButtonProps {
  onHold: () => void;
  /** Defaults to the `hold` token (600 ms). */
  holdMs?: number;
  children: ReactNode;
  /**
   * `stop`: the frame's STOP: transparent with a red edge so it never reads as a main action,
   * red only while held. Its size never changes while held.
   */
  tone?: "default" | "stop";
  disabled?: boolean;
}

/** Commits only after a full press-and-hold; releasing early cancels. A ring fills meanwhile. */
export function HoldButton({ onHold, holdMs = ms("hold"), children, tone = "default", disabled = false }: HoldButtonProps) {
  const id = useId();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tick = useRef<(() => void) | null>(null);
  const [holding, setHolding] = useState(false);
  /** Ms left, shown only under reduced motion (DESIGN §7.5); null otherwise. */
  const [left, setLeft] = useState<number | null>(null);

  const stopTick = () => {
    tick.current?.();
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
    if (timer.current || disabled) return;
    setHolding(true);
    if (prefersReducedMotion()) {
      const clock = sharedClock();
      const startedAt = clock.now();
      setLeft(holdMs);
      tick.current = clock.subscribe((now) => {
        setLeft(toStep(Math.max(0, holdMs - (now - startedAt))));
      });
    }
    timer.current = setTimeout(() => {
      timer.current = null;
      stopTick();
      setHolding(false);
      onHold();
    }, holdMs);
  }, [holdMs, onHold, disabled]);

  useEffect(() => cancel, [cancel]);

  const isHoldKey = (e: KeyboardEvent) => e.key === " " || e.key === "Enter";

  return (
    <button
      type="button"
      className={tone === "stop" ? `${s.hold} ${s.holdStop}` : s.hold}
      data-tone={tone}
      data-holding={holding ? "true" : "false"}
      disabled={disabled}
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
      {tone === "stop" ? (
        // STOP keeps its footprint: under reduced motion the count takes the word's place, in
        // the same grid cell, so nothing beside it moves (F09 review C3).
        <>
          <span className={s.holdFace} aria-hidden="true">
            <span className={left === null ? s.holdCell : `${s.holdCell} ${s.holdHidden}`}>{children}</span>
            <span className={left === null ? `${s.holdCell} ${s.holdCount} ${s.holdHidden}` : `${s.holdCell} ${s.holdCount}`}>
              {ui.holdSeconds(((left ?? holdMs) / 1000).toFixed(1))}
            </span>
          </span>
          <span className={s.srOnly}>{children}</span>
        </>
      ) : (
        <>
          {children}
          {left !== null && <span className={s.holdCount}>{ui.holdCountdown((left / 1000).toFixed(1))}</span>}
        </>
      )}
      {/* Hidden from the name; still read as the button's description through aria-describedby. */}
      <span id={id} className={s.srOnly} aria-hidden="true">
        {ui.holdToConfirm}
      </span>
    </button>
  );
}
