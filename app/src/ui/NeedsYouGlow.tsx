/**
 * The needs-you glow (PLAN F03 "Not in F03", MOTION §3.8): a layer around a face, never inside
 * it. It shows only while the bot waits on the user, breathes at 2.4 s, and settles out over
 * 400 ms once the wait is handled anywhere. Under reduced motion it is a still terracotta ring.
 * Built by S03 (the faces row and the rows); S07's Now reuses it.
 */
import { AnimatePresence, motion as m } from "motion/react";
import type { ReactNode } from "react";
import { motion } from "../design/motion";
import { useReducedMotion } from "../shell/useReducedMotion";
import * as s from "./glow.css";

export function NeedsYouGlow({ on, children }: { on: boolean; children: ReactNode }) {
  const still = useReducedMotion();
  return (
    <span className={s.wrap}>
      <AnimatePresence initial={false}>
        {on && (
          <m.span
            key="glow"
            aria-hidden="true"
            data-glow={still ? "still" : "breathe"}
            className={s.layer}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: still ? motion.fade : motion.settle }}
            transition={still ? motion.fade : motion.card}
          >
            <span className={still ? s.ring : s.glow} />
          </m.span>
        )}
      </AnimatePresence>
      {children}
    </span>
  );
}
