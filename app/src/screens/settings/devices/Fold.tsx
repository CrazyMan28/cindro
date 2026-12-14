/**
 * A fold that opens and closes softly (UI review: folds snapped shut and the content below jumped):
 * its height and opacity move with the card spring, a quiet fade under reduced motion. While it
 * moves it clips; once open it doesn't, so focus rings show.
 */
import { AnimatePresence, motion as m } from "motion/react";
import { type KeyboardEventHandler, type ReactNode, useState } from "react";
import { motion, reduced } from "../../../design/motion";
import { useReducedMotion } from "../../../shell/useReducedMotion";
import * as s from "./devices.css";

export function Fold({ open, className, onKeyDown, children }: { open: boolean; className: string; onKeyDown?: KeyboardEventHandler; children: ReactNode }) {
  const still = useReducedMotion();
  const [moving, setMoving] = useState(false);
  return (
    <AnimatePresence initial={false}>
      {open && (
        <m.div
          key="fold"
          className={`${className} ${s.folding}`}
          data-moving={moving || undefined}
          onKeyDown={onKeyDown}
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={reduced(motion.card, still)}
          onAnimationStart={() => { setMoving(true); }}
          onAnimationComplete={() => { setMoving(false); }}
        >
          {children}
        </m.div>
      )}
    </AnimatePresence>
  );
}
