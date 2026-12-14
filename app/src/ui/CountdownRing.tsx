import type { ReactNode } from "react";
import { useReducedMotion } from "../shell/useReducedMotion";
import * as s from "./countdownRing.css";

const R = 45;
const ROUND = 2 * Math.PI * R;
/** Under a minute left, the ring turns to "needs you". */
const URGENT = 60;

export type RingTone = "live" | "needsYou";

/**
 * A ring that empties as time runs out (`left` of `total`, in seconds), with what it times in the
 * middle. Under reduced motion it still counts (it is progress, not decoration), without easing.
 */
export function CountdownRing({ left, total, tone, children }: { left: number; total: number; tone?: RingTone; children?: ReactNode }) {
  const still = useReducedMotion();
  const share = total > 0 ? Math.max(0, Math.min(1, left / total)) : 0;
  return (
    <span className={s.ring} data-ring="" data-tone={tone ?? (left < URGENT ? "needsYou" : "live")} data-still={still || undefined}>
      <svg className={s.ringSvg} viewBox="0 0 100 100" aria-hidden="true">
        <circle className={s.ringTrack} cx="50" cy="50" r={R} pathLength={ROUND} />
        <circle className={s.ringLeft} cx="50" cy="50" r={R} strokeDasharray={ROUND} strokeDashoffset={ROUND * (1 - share)} />
      </svg>
      {children}
    </span>
  );
}
