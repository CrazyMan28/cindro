/**
 * The Cindro face (BRIEF §3): opens the Cindro sheet, which replaces Settings: four tiles, You,
 * Connected, Safety and About. The sheet lives in `?sheet=` so Back closes it; it grows from the
 * face (MOTION §3.6), on the right on desktop and from the bottom on compact. Esc closes it.
 */
import { useSearch } from "@tanstack/react-router";
import { AnimatePresence, motion as m } from "motion/react";
import { type KeyboardEvent, type RefObject, useId, useRef, useState } from "react";
import { shell } from "../copy/strings";
import { growFrom as GROW, motion } from "../design/motion";
import { tokens } from "../design/tokens";
import { Face } from "../face/Face";
import type { AppSearch, Sheet } from "../routes/search";
import { PanelFrame } from "../screens/settings/PanelFrame";
import { SETTINGS_ROWS } from "../screens/settings/registry";
import { SectionList } from "../screens/settings/SectionList";
import { SettingsResults, SettingsSearchBox } from "../screens/settings/SettingsSearch";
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
  // A place that opened the sheet at a row (a setup card's `row=pair`) starts there, focus included.
  const search: AppSearch = useSearch({ strict: false });
  const [focusRow, setFocusRow] = useState<string | undefined>(() => search.row);
  const startRow = focusRow ? (SETTINGS_ROWS.find((r) => r.id === focusRow)?.in ?? focusRow) : undefined;
  const trap = useDialog({
    ref,
    from,
    onClose,
    initial: () =>
      (startRow ? ref.current?.querySelector<HTMLElement>(`[data-row='${startRow}']`) : null) ??
      ref.current?.querySelector<HTMLElement>("[aria-current='true']") ??
      null,
  });
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
    if (e.key === "/" && !typing) {
      e.preventDefault();
      searchRef.current?.focus();
      return;
    }
    trap(e);
  };
  return (
    <>
      <m.div className={s.scrim} onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={motion.card} />
      <m.div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        className={compact ? `${s.sheetBottom} ${s.sheetFull}` : s.sheet}
        data-size={compact ? "full" : undefined}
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
        <SettingsSearchBox ref={searchRef} query={query} onQuery={setQuery} />
        <SectionList active={active} onPick={(t) => { setFocusRow(undefined); onPick(t); }} />
        {query.trim() ? (
          <SettingsResults
            query={query}
            onPick={(row) => {
              setQuery("");
              setFocusRow(row.id);
              onPick(row.tile);
            }}
          />
        ) : (
          <PanelFrame key={active} tile={active} focusRow={focusRow} />
        )}
      </m.div>
    </>
  );
}

export function CindroFace({ compact }: { compact: boolean }) {
  const sheet = useUrlLayer("sheet");
  const opener = useRef<HTMLButtonElement>(null);

  return (
    <>
      <button ref={opener} type="button" className={s.faceButton} aria-label={shell.cindro} aria-haspopup="dialog" onClick={() => { sheet.open("you"); }}>
        <Face name={shell.cindro} color={CINDRO_COLOR} state="idle" size={32} />
      </button>
      <LayerPortal>
        <AnimatePresence>
          {sheet.value && <CindroSheet key="sheet" active={sheet.value} compact={compact} from={opener} onClose={sheet.close} onPick={sheet.replace} />}
        </AnimatePresence>
      </LayerPortal>
    </>
  );
}
