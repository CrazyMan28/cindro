/**
 * The ask bar (BRIEF §3): find or do anything from anywhere. Ctrl+K opens it on desktop; on
 * compact it floats above the bottom bar. F09 builds the frame (button, dialog, Esc); M1 wires
 * search and sending.
 */
import { AnimatePresence, motion as m } from "motion/react";
import { useEffect, useId, useRef, useState } from "react";
import { shell } from "../copy/strings";
import { motion } from "../design/motion";
import { useLayer } from "./layerStack";
import * as s from "./shell.css";

function AskDialog({ onClose }: { onClose: () => void }) {
  const id = useId();
  const input = useRef<HTMLTextAreaElement>(null);
  useLayer(onClose);
  useEffect(() => { input.current?.focus(); }, []);
  return (
    <>
      <m.div className={s.scrim} onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={motion.fade} />
      <m.div
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        className={s.askDialog}
        initial={{ opacity: 0, y: -12, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: -8, scale: 0.98 }}
        transition={motion.card}
      >
        <label id={id} htmlFor={`${id}-q`} className={s.sectionTitle}>
          {shell.ask}
        </label>
        <textarea id={`${id}-q`} ref={input} className={s.askInput} placeholder={shell.askPlaceholder} />
      </m.div>
    </>
  );
}

export function AskBar({ floating }: { floating: boolean }) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); };
  }, []);

  const close = () => {
    setOpen(false);
    opener.current?.focus();
  };

  const button = (
    <button
      ref={opener}
      type="button"
      className={floating ? s.askFloatButton : s.askButton}
      aria-keyshortcuts="Control+K"
      aria-haspopup="dialog"
      onClick={() => { setOpen(true); }}
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
        <circle cx="11" cy="11" r="6.5" />
        <path d="m16 16 4 4" />
      </svg>
      <span>{shell.askPlaceholder}</span>
      {!floating && <kbd className={s.kbd} aria-hidden="true">Ctrl K</kbd>}
    </button>
  );

  return (
    <>
      {floating ? (
        <div className={s.askFloat} data-region="ask">
          {button}
        </div>
      ) : (
        button
      )}
      <AnimatePresence>{open && <AskDialog onClose={close} />}</AnimatePresence>
    </>
  );
}
