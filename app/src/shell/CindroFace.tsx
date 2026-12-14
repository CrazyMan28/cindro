/**
 * The Cindro face (BRIEF §3): opens the Cindro sheet, which replaces Settings: four tiles, You,
 * Connected, Safety and About. The sheet lives in `?sheet=` so Back closes it; it grows from the
 * face on the right on desktop (MOTION §3.6), and rises from the bottom, opaque, on compact. Under
 * reduced motion it only fades. Esc clears a typed search first, then closes it.
 */
import { X } from "lucide-react";
import { AnimatePresence, motion as m } from "motion/react";
import { type KeyboardEvent, type RefObject, useCallback, useId, useMemo, useRef, useState } from "react";
import { useRouterState, useSearch } from "@tanstack/react-router";
import { shell } from "../copy/strings";
import { growFrom as GROW, motion, reduced } from "../design/motion";
import { tokens } from "../design/tokens";
import { Face } from "../face/Face";
import type { AppSearch, Sheet } from "../routes/search";
import { PanelFrame } from "../screens/settings/PanelFrame";
import { searchRows, type SettingsRow } from "../screens/settings/registry";
import { SectionList } from "../screens/settings/SectionList";
import { SettingsResults, SettingsSearchBox } from "../screens/settings/SettingsSearch";
import { useServices } from "../services/services";
import { useWakeLanding } from "../services/wake";
import { useDialog } from "./dialog";
import { typing } from "./hooks";
import { LayerPortal } from "./LayerPortal";
import * as s from "./shell.css";
import { useReducedMotion } from "./useReducedMotion";
import { useUrlLayer } from "./urlLayer";

/** Cindro wears the first bot colour. */
const CINDRO_COLOR = tokens.botPalette[0];

const RISE = { y: "100%" } as const;
const RISEN = { y: 0 } as const;
const FADE = { opacity: 0 } as const;
const SHOWN = { opacity: 1 } as const;
const GROWN = { opacity: 1, scale: 1 } as const;

interface SheetProps {
  active: Sheet;
  compact: boolean;
  from: RefObject<HTMLElement | null>;
  /** A row to focus when the sheet opens (Ask's pick). */
  row: string | undefined;
  onClose: () => void;
  onPick: (s: Sheet) => void;
}

interface FocusRequest {
  tile: Sheet;
  row: string;
}

function CindroSheet({ active, compact, from, row, onClose, onPick }: SheetProps) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const rm = useReducedMotion();
  const { link } = useServices();
  const [query, setQuery] = useState("");
  // A picked row's focus, asked of the panel that shows it. It stays until the next search or
  // tile pick, so a panel mounted twice (StrictMode) still finds it, and a later one never does.
  const request = useRef<FocusRequest | undefined>(row ? { tile: active, row } : undefined);
  const takeFocus = useCallback((tile: Sheet) => (request.current?.tile === tile ? request.current.row : undefined), []);
  // What already took focus inside (a picked row) keeps it; else the current tile.
  const trap = useDialog({
    ref,
    from,
    onClose,
    initial: () => {
      const el = ref.current;
      const now = document.activeElement;
      if (el && now instanceof HTMLElement && el.contains(now)) return now;
      return el?.querySelector<HTMLElement>("[aria-current='true']") ?? null;
    },
  });
  const hits = useMemo(() => searchRows(query, link?.role ?? "client"), [query, link]);

  const onQuery = (q: string) => {
    request.current = undefined;
    setQuery(q);
  };
  const pick = (hit: SettingsRow) => {
    // Focus stays in the sheet while the hits leave and the row's panel arrives.
    searchRef.current?.focus();
    request.current = { tile: hit.tile, row: hit.id };
    setQuery("");
    if (hit.tile !== active) onPick(hit.tile);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
    if (e.key === "/" && plain && !typing(e.target)) {
      e.preventDefault();
      searchRef.current?.focus();
      return;
    }
    if (e.key === "Escape" && query) {
      e.preventDefault();
      onQuery("");
      searchRef.current?.focus();
      return;
    }
    trap(e);
  };

  const hidden = rm ? FADE : compact ? RISE : GROW;
  const shown = rm ? SHOWN : compact ? RISEN : GROWN;
  return (
    <>
      <m.div className={s.scrim} onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={reduced(motion.card, rm)} />
      <m.div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        className={compact ? `${s.sheetBottom} ${s.sheetFull}` : s.sheet}
        data-size={compact ? "full" : undefined}
        initial={hidden}
        animate={shown}
        exit={hidden}
        transition={reduced(motion.card, rm)}
        onKeyDown={onKeyDown}
      >
        <div className={s.sheetHead}>
          <Face name={shell.cindro} color={CINDRO_COLOR} state="idle" size={40} />
          <h2 id={id} className={s.sheetTitle}>{shell.cindro}</h2>
          <button type="button" className={s.closeButton} aria-label={shell.close} onClick={onClose}>
            <X size={tokens.size.glyph} aria-hidden="true" />
          </button>
        </div>
        <SettingsSearchBox
          ref={searchRef}
          query={query}
          onQuery={onQuery}
          onDown={() => { ref.current?.querySelector<HTMLElement>("[data-hits] button")?.focus(); }}
          onEnter={() => {
            const first = hits[0];
            if (first) pick(first.row);
          }}
        />
        {!query.trim() && (
          <SectionList
            active={active}
            onPick={(t) => {
              request.current = undefined;
              onPick(t);
            }}
          />
        )}
        {/* The panel and the results cross in one grid cell (shell.css sheetStage: the strict style-src). */}
        <div className={s.sheetStage}>
          <AnimatePresence initial={false}>
            {query.trim() ? (
              <SettingsResults key="results" query={query} hits={hits} onPick={pick} onTop={() => { searchRef.current?.focus(); }} />
            ) : (
              <PanelFrame key={active} tile={active} takeFocus={takeFocus} />
            )}
          </AnimatePresence>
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
  const picked = useRouterState({ select: (st) => st.location.state.row });
  // A place that opened the sheet at a row (a setup card's `?row=pair`, P04) starts there too.
  const search: AppSearch = useSearch({ strict: false });
  const row = picked ?? search.row;
  return (
    <LayerPortal>
      <AnimatePresence>
        {sheet.value && <CindroSheet key="sheet" active={sheet.value} compact={compact} from={from} row={row} onClose={sheet.close} onPick={sheet.replace} />}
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
