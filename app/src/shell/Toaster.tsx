/** Toasts (BRIEF §4): short, bottom centre, a polite live region. */
import { AnimatePresence, motion as m } from "motion/react";
import { motion } from "../design/motion";
import { useToasts } from "../services/services";
import * as s from "./shell.css";

export function Toaster() {
  const { toasts } = useToasts();
  return (
    <div className={s.toaster} role="log" aria-live="polite">
      <AnimatePresence>
        {toasts.map((t) => (
          <m.div key={t.id} className={s.toast} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} transition={motion.land}>
            {t.text}
          </m.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
