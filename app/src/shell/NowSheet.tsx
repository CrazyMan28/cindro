/**
 * The Now sheet (S07): on medium and compact windows the side column has no room, so the Now
 * pill opens its parts (each bot's line, the live work, Coming up, Devices) as a sheet. It lives
 * in `?now` so Back closes it; on wider windows the column is there and the sheet steps away.
 */
import { AnimatePresence, motion as m } from "motion/react";
import { type RefObject, useEffect, useId, useRef } from "react";
import { shell } from "../copy/strings";
import { growFrom as GROW, motion } from "../design/motion";
import { RailParts } from "./ActivityRail";
import { useDialog } from "./dialog";
import { LayerPortal } from "./LayerPortal";
import * as s from "./shell.css";
import { useSide } from "./side";
import { useUrlLayer } from "./urlLayer";
import { useReducedMotion } from "./useReducedMotion";

/** On compact the sheet rises from the bottom edge; elsewhere it grows from the pill (MOTION §3.6). */
const RISE = { opacity: 0, y: "100%" } as const;

function Sheet({ compact, from, onClose }: { compact: boolean; from: RefObject<HTMLElement | null>; onClose: () => void }) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const onKeyDown = useDialog({ ref, from, onClose, initial: () => ref.current?.querySelector<HTMLElement>("button") ?? null });
  // Reduced motion: a fade only, never a scale jump on the way out.
  const reduced = useReducedMotion();
  const away = reduced ? { opacity: 0 } : compact ? RISE : GROW;
  return (
    <>
      <m.div className={s.scrim} onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={motion.card} />
      <m.div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        className={compact ? s.sheetBottom : s.sheet}
        initial={away}
        animate={reduced ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
        exit={away}
        transition={reduced ? motion.fade : motion.card}
        onKeyDown={onKeyDown}
      >
        <div className={s.sheetHead}>
          <h2 id={id} className={s.sheetTitle}>{shell.nowSheet}</h2>
          <button type="button" className={s.iconButton} aria-label={shell.close} onClick={onClose}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>
        <RailParts inSheet />
      </m.div>
    </>
  );
}

/** Mounted once in the frame. `sheet`: the side slot is a sheet at this width (no column). */
export function NowSheet({ compact, sheet }: { compact: boolean; sheet: boolean }) {
  const layer = useUrlLayer("now");
  const { value, close } = layer;
  const side = useSide();
  const open = value === true && sheet;
  // Grown into a column: the sheet has nothing to add, so it closes, once per opening (Back lands
  // later in a browser, and every resize event until then would go back again).
  const closing = useRef(false);
  useEffect(() => {
    if (value !== true) {
      closing.current = false;
      return;
    }
    if (sheet || closing.current) return;
    closing.current = true;
    close();
  }, [value, sheet, close]);
  return (
    <LayerPortal>
      <AnimatePresence>{open && <Sheet key="now" compact={compact} from={side.pill} onClose={close} />}</AnimatePresence>
    </LayerPortal>
  );
}
