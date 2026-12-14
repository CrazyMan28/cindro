/**
 * The Cindro face (BRIEF §3): opens the Cindro sheet, which replaces Settings: four tiles, You,
 * Connected, Safety and About. The sheet lives in `?sheet=` so Back closes it; it grows from the
 * face (MOTION §3.6), on the right on desktop and from the bottom on compact. Esc closes it.
 */
import { AnimatePresence, motion as m } from "motion/react";
import { type RefObject, useId, useRef } from "react";
import { shell } from "../copy/strings";
import { growFrom as GROW, motion } from "../design/motion";
import { tokens } from "../design/tokens";
import { Face } from "../face/Face";
import { SHEETS, type Sheet } from "../routes/search";
import { useWakeLanding } from "../services/wake";
import { useDialog } from "./dialog";
import { LayerPortal } from "./LayerPortal";
import * as s from "./shell.css";
import { useUrlLayer } from "./urlLayer";

/** Cindro wears the first bot colour. */
const CINDRO_COLOR = tokens.botPalette[0];

interface SheetProps {
  active: Sheet;
  compact: boolean;
  from: RefObject<HTMLElement | null>;
  onClose: () => void;
  onPick: (s: Sheet) => void;
}

function CindroSheet({ active, compact, from, onClose, onPick }: SheetProps) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const onKeyDown = useDialog({ ref, from, onClose, initial: () => ref.current?.querySelector<HTMLElement>("[aria-current='true']") ?? null });
  return (
    <>
      <m.div className={s.scrim} onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={motion.card} />
      <m.div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        className={compact ? s.sheetBottom : s.sheet}
        initial={GROW}
        animate={{ opacity: 1, scale: 1 }}
        exit={GROW}
        transition={motion.card}
        onKeyDown={onKeyDown}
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
              <span className={s.tileTitle}>{shell.sheetTiles[k].title}</span>
              <span className={s.tileHint}>{shell.sheetTiles[k].hint}</span>
            </button>
          ))}
        </div>
      </m.div>
    </>
  );
}

/**
 * The Cindro sheet's layer, wherever `?sheet=` is set. The bars host it beside the face; a page
 * with no bars (setup, S11) has Shell host it, so a setup card's place still opens.
 */
export function CindroSheetLayer({ compact, from }: { compact: boolean; from: RefObject<HTMLElement | null> }) {
  const sheet = useUrlLayer("sheet");
  return (
    <LayerPortal>
      <AnimatePresence>
        {sheet.value && <CindroSheet key="sheet" active={sheet.value} compact={compact} from={from} onClose={sheet.close} onPick={sheet.replace} />}
      </AnimatePresence>
    </LayerPortal>
  );
}

export function CindroFace({ compact }: { compact: boolean }) {
  const sheet = useUrlLayer("sheet");
  const opener = useRef<HTMLButtonElement>(null);
  const landing = useWakeLanding();

  return (
    <>
      <button ref={opener} type="button" className={s.faceButton} aria-label={shell.cindro} aria-haspopup="dialog" onClick={() => { sheet.open("you"); }}>
        {/* The wake's landing spot (S01): hidden while the wake's face flies onto it, then shown. */}
        <m.span
          className={s.faceLanding}
          data-wake-target=""
          data-landing={String(landing)}
          initial={false}
          animate={{ opacity: landing ? 0 : 1 }}
          transition={motion.fade}
        >
          <Face name={shell.cindro} color={CINDRO_COLOR} state="idle" size={32} />
        </m.span>
      </button>
      <CindroSheetLayer compact={compact} from={opener} />
    </>
  );
}
