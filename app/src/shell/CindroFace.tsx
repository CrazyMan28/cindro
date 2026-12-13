/**
 * The Cindro face (BRIEF §3): opens the Cindro sheet, which replaces Settings: four tiles, You,
 * Connected, Safety and About. The sheet lives in `?sheet=` so Back closes it; it rises from
 * the right on desktop and from the bottom on compact. Esc closes it.
 */
import { useNavigate, useSearch } from "@tanstack/react-router";
import { AnimatePresence, motion as m } from "motion/react";
import { useId, useRef } from "react";
import { shell } from "../copy/strings";
import { motion } from "../design/motion";
import { tokens } from "../design/tokens";
import { Face } from "../face/Face";
import { SHEETS, type Sheet } from "../routes/search";
import { useLayer } from "./layerStack";
import * as s from "./shell.css";

/** Cindro wears the first bot colour. */
const CINDRO_COLOR = tokens.botPalette[0];

function CindroSheet({ active, compact, onClose, onPick }: { active: Sheet; compact: boolean; onClose: () => void; onPick: (s: Sheet) => void }) {
  const id = useId();
  useLayer(onClose);
  const from = compact ? { y: "100%" } : { x: "100%" };
  return (
    <>
      <m.div className={s.scrim} onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={motion.fade} />
      <m.div
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        className={compact ? s.sheetBottom : s.sheet}
        initial={from}
        animate={{ x: 0, y: 0 }}
        exit={from}
        transition={motion.card}
      >
        <div className={s.sheetHead}>
          <Face name={shell.cindro} color={CINDRO_COLOR} state="idle" size={40} />
          <h2 id={id} className={s.sheetTitle}>{shell.cindro}</h2>
          <button type="button" className={s.iconButton} aria-label={shell.close} onClick={onClose}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>
        <div className={s.sheetTiles}>
          {SHEETS.map((k) => (
            <button key={k} type="button" className={s.tile} aria-current={k === active ? "true" : undefined} onClick={() => { onPick(k); }}>
              <span>{shell.sheetTiles[k].title}</span>
              <span className={s.tileHint}>{shell.sheetTiles[k].hint}</span>
            </button>
          ))}
        </div>
      </m.div>
    </>
  );
}

export function CindroFace({ compact }: { compact: boolean }) {
  const sheet = useSearch({ strict: false, select: (q) => q.sheet });
  const navigate = useNavigate();
  const opener = useRef<HTMLButtonElement>(null);

  const setSheet = (next: Sheet | undefined) => {
    void navigate({
      to: ".",
      search: (prev) => {
        const rest = { ...prev };
        delete rest.sheet;
        return next ? { ...rest, sheet: next } : rest;
      },
    });
  };
  const close = () => {
    setSheet(undefined);
    opener.current?.focus();
  };

  return (
    <>
      <button ref={opener} type="button" className={s.faceButton} aria-label={shell.cindro} aria-haspopup="dialog" onClick={() => { setSheet("you"); }}>
        <Face name={shell.cindro} color={CINDRO_COLOR} state="idle" size={32} />
      </button>
      <AnimatePresence>{sheet && <CindroSheet active={sheet} compact={compact} onClose={close} onPick={setSheet} />}</AnimatePresence>
    </>
  );
}
