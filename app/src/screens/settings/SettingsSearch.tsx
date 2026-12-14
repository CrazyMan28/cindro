/**
 * Search across every tile's rows (S12). The hits sit straight under the box, counted; ArrowDown
 * reaches them and Enter picks the first. A hit found by a row's own words shows the word.
 */
import { X } from "lucide-react";
import { motion as m } from "motion/react";
import type { KeyboardEvent, Ref } from "react";
import { settings as copy, shell } from "../../copy/strings";
import { motion, reduced } from "../../design/motion";
import { tokens } from "../../design/tokens";
import { useAskCindro } from "../../services/settings";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { AskCindro } from "../../ui/AskCindro";
import { rowLabel, type SearchHit, type SettingsRow } from "./registry";
import * as s from "./settings.css";

interface BoxProps {
  query: string;
  onQuery: (q: string) => void;
  /** ArrowDown: on to the hits. */
  onDown: () => void;
  /** Enter: the first hit. */
  onEnter: () => void;
  ref?: Ref<HTMLInputElement>;
}

export function SettingsSearchBox({ query, onQuery, onDown, onEnter, ref }: BoxProps) {
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      onDown();
    } else if (e.key === "Enter") {
      e.preventDefault();
      onEnter();
    }
  };
  return (
    <div className={s.searchWrap}>
      <input
        ref={ref}
        type="search"
        className={s.search}
        aria-label={copy.search}
        placeholder={copy.search}
        value={query}
        onChange={(e) => { onQuery(e.target.value); }}
        onKeyDown={onKeyDown}
      />
      {query && (
        <button type="button" className={s.clear} aria-label={copy.clearSearch} onClick={() => { onQuery(""); }}>
          <X size={tokens.size.glyph} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

/** Arrows move through the hits; Up from the first goes back to the box. */
function hitKeys(onTop: () => void) {
  return (e: KeyboardEvent<HTMLUListElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    e.preventDefault();
    if (at + step < 0) onTop();
    else buttons[Math.min(at + step, buttons.length - 1)]?.focus();
  };
}

interface ResultsProps {
  query: string;
  hits: readonly SearchHit[];
  onPick: (row: SettingsRow) => void;
  onTop: () => void;
  ref?: Ref<HTMLDivElement>;
}

export function SettingsResults({ query, hits, onPick, onTop, ref }: ResultsProps) {
  const ask = useAskCindro();
  const rm = useReducedMotion();
  const q = query.trim();
  return (
    <m.div ref={ref} className={s.panel} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={reduced(motion.fade, rm)}>
      {hits.length === 0 ? (
        <div className={s.empty}>
          <p className={s.note}>{copy.noMatch(q)}</p>
          <AskCindro panel={q} onAsk={() => { ask(q); }} />
        </div>
      ) : (
        <>
          <p className={s.hitCount} role="status">{copy.hits(hits.length)}</p>
          <ul className={s.rows} data-hits="" onKeyDown={hitKeys(onTop)}>
            {hits.map(({ row, parts, matched }) => (
              <li key={row.id} className={s.rowItem}>
                <button type="button" className={s.row} aria-label={`${rowLabel(row)} · ${shell.sheetTiles[row.tile].title}`} onClick={() => { onPick(row); }}>
                  <span>
                    {parts.map((p, i) => (p.match ? <mark key={i} className={s.mark}>{p.text}</mark> : <span key={i}>{p.text}</span>))}
                    {matched && (
                      <span className={s.rowLine}>
                        {" · "}
                        <mark className={s.mark}>{matched}</mark>
                      </span>
                    )}
                  </span>
                  <span className={s.rowTile}>{shell.sheetTiles[row.tile].title}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </m.div>
  );
}
