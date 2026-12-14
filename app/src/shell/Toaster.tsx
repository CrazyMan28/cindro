/** Toasts (BRIEF §4): short, bottom centre, a polite live region; a failure's toast has Try again. */
import { AnimatePresence, motion as m } from "motion/react";
import { motion } from "../design/motion";
import { useToasts } from "../services/services";
import * as s from "./shell.css";

export function Toaster() {
  const { toasts, dismiss } = useToasts();
  return (
    <div className={s.toaster} role="log" aria-live="polite">
      <AnimatePresence>
        {toasts.map((t) => (
          <m.div key={t.id} className={s.toast} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} transition={motion.land}>
            {t.text}
            {t.action && (
              <button type="button" className={s.toastAction} onClick={() => { dismiss(t.id); t.action?.run(); }}>
                {t.action.label}
              </button>
            )}
          </m.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
