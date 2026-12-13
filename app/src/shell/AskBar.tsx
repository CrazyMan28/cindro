/**
 * The ask bar (BRIEF §3): find or do anything from anywhere. Ctrl+K opens it on desktop; on
 * compact it floats above the bottom bar, under the Now pill. It lives in `?ask=` (ARCHITECTURE
 * 5.3), so Back closes it. The dialog grows from the bar that opened it (MOTION §3.6). F09 builds
 * the frame (bar, dialog, focus, Esc); S10 wires search and sending.
 */
import { AnimatePresence, motion as m } from "motion/react";
import { type RefObject, useEffect, useId, useRef } from "react";
import { shell } from "../copy/strings";
import { growFrom as GROW, motion } from "../design/motion";
import { useDialog } from "./dialog";
import { LayerPortal } from "./LayerPortal";
import { NowPill } from "./NowPill";
import * as s from "./shell.css";
import { useUrlLayer } from "./urlLayer";


function AskDialog({ text, bottom, from, onClose }: { text: string; bottom: boolean; from: RefObject<HTMLElement | null>; onClose: () => void }) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const onKeyDown = useDialog({ ref, from, onClose, initial: () => input.current });
  return (
    <>
      <m.div className={s.scrim} onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={motion.card} />
      <m.div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        className={bottom ? `${s.askDialog} ${s.askDialogBottom}` : s.askDialog}
        initial={GROW}
        animate={{ opacity: 1, scale: 1 }}
        exit={GROW}
        transition={motion.card}
        onKeyDown={onKeyDown}
      >
        <label id={id} htmlFor={`${id}-q`} className={s.srOnly}>
          {shell.ask}
        </label>
        <textarea id={`${id}-q`} ref={input} className={s.askInput} placeholder={shell.askPlaceholder} defaultValue={text} />
      </m.div>
    </>
  );
}

function SearchIcon() {
  return (
    <svg className={s.askIcon} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4 4" />
    </svg>
  );
}

export function AskBar({ floating, short = false }: { floating: boolean; short?: boolean }) {
  const ask = useUrlLayer("ask");
  const opener = useRef<HTMLButtonElement>(null);
  const open = useRef(() => { ask.open(ask.value ?? ""); });
  useEffect(() => { open.current = () => { ask.open(ask.value ?? ""); }; });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Ctrl only: nothing here is bound to the Apple key.
      if (e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        open.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); };
  }, []);

  const words = short ? shell.askShort : shell.askPlaceholder;
  const button = (
    <button
      ref={opener}
      type="button"
      className={floating ? s.askFloatButton : s.askButton}
      aria-label={shell.askPlaceholder}
      aria-keyshortcuts="Control+K"
      aria-haspopup="dialog"
      onClick={() => { open.current(); }}
    >
      <SearchIcon />
      <span className={s.askWords}>{words}</span>
      {!floating && <kbd className={s.kbd} aria-hidden="true">Ctrl K</kbd>}
    </button>
  );

  return (
    <>
      {floating ? (
        <div className={s.askFloat} data-region="ask">
          <div className={s.floatItem}>
            <NowPill />
          </div>
          {button}
        </div>
      ) : (
        button
      )}
      <LayerPortal>
        <AnimatePresence>{ask.value !== undefined && <AskDialog key="ask" text={ask.value} bottom={floating} from={opener} onClose={ask.close} />}</AnimatePresence>
      </LayerPortal>
    </>
  );
}
