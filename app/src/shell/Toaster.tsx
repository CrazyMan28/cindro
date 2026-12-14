/**
 * Toasts (BRIEF §4): short, bottom centre (above the composer when one is on screen), a polite
 * live region; Undo where a change can be undone, Try again on a failure. A toast's clock stops
 * while the pointer or focus is on it, so its Undo can always be reached (WCAG 2.2.1). Its action
 * runs only while it is up: a click during the exit animation does nothing.
 */
import { AnimatePresence, motion as m } from "motion/react";
import { motion } from "../design/motion";
import { useToasts } from "../services/services";
import * as s from "./shell.css";

/** At most this many toasts at once (the newest), so they never wall off the page under them. */
const SHOWN = 2;

export function Toaster() {
  const { toasts, act, hold, release } = useToasts();
  return (
    <div className={s.toaster} role="log" aria-live="polite">
      <AnimatePresence>
        {toasts.slice(-SHOWN).map((t) => (
          <m.div
            key={t.id}
            className={s.toast}
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={motion.land}
            onPointerEnter={() => { hold(t.id); }}
            onPointerLeave={() => { release(t.id); }}
            onFocus={() => { hold(t.id); }}
            onBlur={() => { release(t.id); }}
          >
            <span>{t.text}</span>
            {t.action && (
              <button type="button" className={s.toastAction} onClick={() => { act(t.id); }}>
                {t.action.label}
              </button>
            )}
          </m.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
