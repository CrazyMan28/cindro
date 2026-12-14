/**
 * Toasts (BRIEF §4): short, bottom centre, Undo where a change can be undone, Try again on a
 * failure. The container is one polite live region that is always mounted, so a screen reader
 * hears each toast as it is put in (a region born with its words is often not read). Each toast
 * is a status named by its words (`aria-labelledby`), not a second live region. With a chat on
 * screen the toasts sit above its composer, never on it. A toast's clock stops while the pointer
 * or focus is on it, so its Undo can always be reached (WCAG 2.2.1). Its action runs only while it
 * is up: a click during the exit animation does nothing.
 */
import { AnimatePresence, motion as m } from "motion/react";
import { useId, useLayoutEffect, useRef } from "react";
import { motion } from "../design/motion";
import { vars } from "../design/theme.css";
import { useToasts } from "../services/services";
import type { Toast } from "../services/services";
import * as s from "./shell.css";

/** At most this many toasts at once (the newest), so they never wall off the page under them. */
const SHOWN = 2;

type ToastControls = Pick<ReturnType<typeof useToasts>, "act" | "hold" | "release">;

function ToastItem({ t, act, hold, release }: { t: Toast } & ToastControls) {
  const textId = useId();
  return (
    // Rises less than the gap above the composer, so it never touches it, even mid-rise.
    <m.div
      role="status"
      aria-live="off"
      aria-labelledby={textId}
      className={s.toast}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 8 }}
      transition={motion.land}
      onPointerEnter={() => { hold(t.id); }}
      onPointerLeave={() => { release(t.id); }}
      onFocus={() => { hold(t.id); }}
      onBlur={() => { release(t.id); }}
    >
      <span id={textId}>{t.text}</span>
      {t.action && (
        <button type="button" className={s.toastAction} onClick={() => { act(t.id); }}>
          {t.action.label}
        </button>
      )}
    </m.div>
  );
}

export function Toaster() {
  const { toasts, act, hold, release } = useToasts();
  const box = useRef<HTMLDivElement>(null);
  const shown = toasts.length > 0;
  // Lifts the toasts above the chat's composer while any are shown (nothing with no composer).
  useLayoutEffect(() => {
    const dock = document.querySelector<HTMLElement>("[data-dock='composer']");
    if (!shown || !box.current || !dock) return;
    const style = box.current.style;
    const measure = () => {
      const r = dock.getBoundingClientRect();
      const lift = r.height > 0 && r.top < window.innerHeight ? Math.max(0, Math.round(window.innerHeight - r.top)) : 0;
      style.bottom = lift > 0 ? `calc(${String(lift)}px + ${vars.space.s4})` : "";
    };
    measure();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : undefined;
    ro?.observe(dock);
    window.addEventListener("resize", measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", measure);
      style.bottom = "";
    };
  }, [shown]);
  return (
    <div ref={box} className={s.toaster} data-testid="toasts" aria-live="polite" aria-relevant="additions text">
      <AnimatePresence>
        {toasts.slice(-SHOWN).map((t) => (
          <ToastItem key={t.id} t={t} act={act} hold={hold} release={release} />
        ))}
      </AnimatePresence>
    </div>
  );
}
