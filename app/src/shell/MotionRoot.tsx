/**
 * One MotionConfig for the app (ARCHITECTURE 6.2): motion is reduced when the OS asks or when
 * Cindro's own setting puts `data-motion="reduced"` on <html>. Both are followed live. One
 * LayoutGroup at the root, so shared elements (layoutId) move between any two places.
 */
import { LayoutGroup, MotionConfig } from "motion/react";
import type { ReactNode } from "react";
import { useReducedMotion } from "./useReducedMotion";

export function MotionRoot({ children }: { children: ReactNode }) {
  const reduced = useReducedMotion();
  return (
    <MotionConfig reducedMotion={reduced ? "always" : "never"}>
      <LayoutGroup>{children}</LayoutGroup>
    </MotionConfig>
  );
}
