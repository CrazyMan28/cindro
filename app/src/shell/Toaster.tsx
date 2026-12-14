/** Toasts (BRIEF §4): short, bottom centre, a polite live region; Undo where a change can be undone, Try again on a failure. */
import { AnimatePresence, motion as m } from "motion/react";
import { motion } from "../design/motion";
import { useToasts } from "../services/services";
import * as s from "./shell.css";

export function Toaster() {
  const { toasts, dismiss } = useToasts();
  return (
    <div className={s.toaster}>
      <AnimatePresence>
        {toasts.map((t) => (
          <m.div key={t.id} role="status" aria-label={t.text} className={s.toast} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }} transition={motion.land}>
            <span>{t.text}</span>
            {t.action && (
              <button
                type="button"
                className={s.toastAction}
                onClick={() => {
                  t.action?.run();
                  dismiss(t.id);
                }}
              >
                {t.action.label}
              </button>
            )}
          </m.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
