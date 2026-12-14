/**
 * Small marks and moves the Library's rows and cards share. The marks are decorative: the words
 * beside them carry the meaning.
 */
import { AnimatePresence, motion as mo } from "motion/react";
import type { ReactNode } from "react";
import { motion } from "../../../design/motion";
import * as l from "./library.css";

/** An add form opening where its button was: a height reveal (reduced motion: MotionConfig). */
export function Unfold({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <AnimatePresence initial={false}>
      {open && (
        <mo.div key="unfold" className={l.unfold} initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={motion.card}>
          {children}
        </mo.div>
      )}
    </AnimatePresence>
  );
}

/** Points right; turns down when its disclosure is open (library.css `chevron`). */
export function Chevron() {
  return (
    <svg className={l.chevron} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}

/** A pin, for what's kept on top. */
export function Pin() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 17v5M8 3h8l-1 6 3 4H6l3-4z" />
    </svg>
  );
}
