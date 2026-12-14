/**
 * What Open, More, Browse or a form shows: it grows open and folds shut (motion.card); under
 * reduced motion it only fades.
 */
import { AnimatePresence, motion as m } from "motion/react";
import type { ReactNode } from "react";
import { motion, reduced } from "../../../design/motion";
import { useReducedMotion } from "../../../shell/useReducedMotion";
import * as s from "./connected.css";

export function Fold({ open, children, className = s.fold }: { open: boolean; children: ReactNode; className?: string }) {
  const still = useReducedMotion();
  const shut = still ? { opacity: 0 } : { opacity: 0, height: 0 };
  const shown = still ? { opacity: 1 } : { opacity: 1, height: "auto" };
  return (
    <AnimatePresence initial={false}>
      {open && (
        <m.div key="fold" className={className} initial={shut} animate={shown} exit={shut} transition={reduced(motion.card, still)}>
          {children}
        </m.div>
      )}
    </AnimatePresence>
  );
}
