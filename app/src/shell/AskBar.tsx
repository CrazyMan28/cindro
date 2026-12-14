/**
 * The ask bar (BRIEF §3): find or do anything from anywhere. Ctrl+K opens it on desktop; on
 * compact it floats above the bottom bar, under the Now pill. It lives in `?ask=` (ARCHITECTURE
 * 5.3), so Back closes it. The dialog grows from the bar that opened it (MOTION §3.6). F09 builds
 * the frame (bar, dialog, focus, Esc); S10 fills it: grouped results from services/searchFanout,
 * an honest coverage line, arrow keys and Enter, `?` for the keys, and "Ask Cindro" last.
 */
import { AnimatePresence, motion as m } from "motion/react";
import { type KeyboardEvent as ReactKey, type RefObject, useEffect, useId, useRef, useState } from "react";
import { ask as t, shell } from "../copy/strings";
import { growFrom as GROW, motion, reduced, stagger } from "../design/motion";
import { tokens } from "../design/tokens";
import { type Hit, useAskPick, useAskSearch } from "../services/searchFanout";
import { useDialog } from "./dialog";
import { LayerPortal } from "./LayerPortal";
import { NowPill } from "./NowPill";
import * as s from "./shell.css";
import { useUrlLayer } from "./urlLayer";
import { useReducedMotion } from "./useReducedMotion";


/** Keeps the active row in view inside the results' scroll box. */
function keepInView(el: HTMLElement | null) {
  const box = el?.closest<HTMLElement>("[role=listbox]");
  if (!el || !box) return;
  if (el.offsetTop < box.scrollTop) box.scrollTop = el.offsetTop;
  else if (el.offsetTop + el.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = el.offsetTop + el.offsetHeight - box.clientHeight;
}

function Option({ hit, optionId, active, onPick, onHover, ask = false }: { hit: Hit; optionId: string; active: boolean; onPick: () => void; onHover: () => void; ask?: boolean }) {
  return (
    <div
      id={optionId}
      role="option"
      aria-selected={active}
      ref={active ? keepInView : undefined}
      className={ask ? s.askCindro : s.askOption}
      onClick={onPick}
      onPointerMove={onHover}
    >
      <span className={s.askOptionTitle}>{hit.title}</span>
      {hit.detail && <span className={s.askOptionDetail}>{ask ? `“${hit.detail}”` : hit.detail}</span>}
    </div>
  );
}

function Keys() {
  return (
    <table className={s.askKeys} aria-label={t.keysTitle}>
      <thead className={s.srOnly}>
        <tr>
          <th scope="col">{t.keyHead}</th>
          <th scope="col">{t.actionHead}</th>
        </tr>
      </thead>
      <tbody>
        {t.keys.map(([key, does]) => (
          <tr key={key}>
            <td className={s.askKeyName}>{key}</td>
            <td className={s.askKeyCell}>{does}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function AskDialog({ text, bottom, from, onClose }: { text: string; bottom: boolean; from: RefObject<HTMLElement | null>; onClose: () => void }) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const onKeyDown = useDialog({ ref, from, onClose, initial: () => input.current });
  const [q, setQ] = useState(text);
  const [active, setActive] = useState<string>();
  const { groups, coverage } = useAskSearch(q);
  const pick = useAskPick();
  const still = useReducedMotion();
  const words = q.trim();
  const keysOnly = words === "?";
  const askRow: Hit | undefined = words && !keysOnly ? { id: "ask", title: t.askCindro, detail: words, pick: { kind: "ask", text: words } } : undefined;
  const rows = [...groups.flatMap((g) => g.hits), ...(askRow ? [askRow] : [])];
  const at = rows.findIndex((r) => r.id === active);
  const optionId = (rowId: string) => `${id}-o-${rowId}`;
  const listId = `${id}-list`;

  const move = (step: number) => {
    const n = rows.length;
    if (n === 0) return;
    const next = at < 0 ? (step > 0 ? 0 : n - 1) : (at + step + n) % n;
    setActive(rows[next]?.id);
  };
  const onInputKey = (e: ReactKey<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      move(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      move(-1);
    } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      const row = rows[at] ?? rows[0];
      if (row) pick(row.pick);
    }
  };
  const option = (hit: Hit, ask = false) => (
    <Option
      key={hit.id}
      hit={hit}
      ask={ask}
      optionId={optionId(hit.id)}
      active={hit.id === active}
      onPick={() => { pick(hit.pick); }}
      onHover={() => { if (hit.id !== active) setActive(hit.id); }}
    />
  );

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
        <input
          id={`${id}-q`}
          ref={input}
          role="combobox"
          aria-expanded={rows.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          {...(at >= 0 ? { "aria-activedescendant": optionId(rows[at]?.id ?? "") } : {})}
          autoComplete="off"
          spellCheck={false}
          className={s.askInput}
          placeholder={shell.askPlaceholder}
          value={q}
          onChange={(e) => { setQ(e.target.value); setActive(undefined); }}
          onKeyDown={onInputKey}
        />
        {keysOnly ? (
          <Keys />
        ) : (
          words && (
            <>
              <p className={s.askCoverage}>{coverage}</p>
              <div id={listId} role="listbox" aria-label={t.results} className={s.askResults}>
                {groups.map((g, i) => (
                  <m.div
                    key={g.key}
                    role="group"
                    aria-labelledby={`${id}-g-${g.key}`}
                    initial={{ opacity: 0, y: still ? 0 : tokens.space.s2 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ ...reduced(motion.card, still), delay: stagger(i) }}
                  >
                    <div id={`${id}-g-${g.key}`} role="presentation" className={s.askGroupTitle}>
                      {t.groups[g.key]}
                    </div>
                    {g.hits.map((h) => option(h))}
                  </m.div>
                ))}
                {askRow && option(askRow, true)}
              </div>
              {!bottom && <p className={s.askHint} aria-hidden="true">{t.hint}</p>}
            </>
          )
        )}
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
