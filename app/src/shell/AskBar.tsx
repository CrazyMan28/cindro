/**
 * The ask bar (BRIEF §3): find or do anything from anywhere. Ctrl+K opens it on desktop; on
 * compact it floats above the bottom bar, under the Now pill. It lives in `?ask=` (ARCHITECTURE
 * 5.3), so Back closes it. The dialog grows from the bar that opened it (MOTION §3.6). F09 builds
 * the frame (bar, dialog, focus, Esc); S10 fills it: grouped results from services/searchFanout
 * (recent chats and places before you type), the active row (the first, until you move), a
 * quiet coverage footer, arrow keys and Enter, `?` for the keys, and "Ask Cindro" pinned last.
 */
import { AnimatePresence, motion as m, useIsPresent } from "motion/react";
import { type KeyboardEvent as ReactKey, type ReactNode, type RefObject, useEffect, useId, useRef, useState } from "react";
import { type AskKey, ask as t, shell } from "../copy/strings";
import { growFrom as GROW, motion, reduced, stagger } from "../design/motion";
import { tokens } from "../design/tokens";
import { Face } from "../face/Face";
import { useBotRows } from "../services/bots";
import { type Hit, type HitKind, splitMatch, useAskPick, useAskSearch, usePrefetchAsk } from "../services/searchFanout";
import { domId, isImeEnter } from "../ui/keys";
import { useDialog } from "./dialog";
import { LayerPortal } from "./LayerPortal";
import { NowPill } from "./NowPill";
import * as s from "./shell.css";
import { useUrlLayer } from "./urlLayer";
import { useReducedMotion } from "./useReducedMotion";

/**
 * Keeps the active row in view inside the results' scroll box (its scroll margin clears the
 * sticky group titles and Ask Cindro). jsdom has no scrollIntoView.
 */
function keepInView(el: HTMLElement | null) {
  if (el && typeof Reflect.get(el, "scrollIntoView") === "function") el.scrollIntoView({ block: "nearest" });
}

const ICON = { width: tokens.size.glyph, height: tokens.size.glyph, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" } as const;

/** One stroke icon per kind of row. */
const PATHS: Record<Exclude<HitKind, "bot" | "ask">, ReactNode> = {
  chat: <path d="M5 5h14v10H9l-4 4z" />,
  memory: <path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6" />,
  note: <path d="M7 3h7l4 4v14H7zM14 3v4h4M10 12h5M10 16h5" />,
  task: <path d="M4 12l5 5L20 6" />,
  skill: <path d="M15 4 9 20" />,
  command: <path d="M15 4 9 20" />,
  place: <path d="M5 12h14M13 6l6 6-6 6" />,
  page: <path d="M5 4h14v16H5zM5 9h14" />,
  setting: <path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 3v2M12 19v2M3 12h2M19 12h2" />,
};

function BotFace({ botId }: { botId: string }) {
  const row = useBotRows()?.find((r) => r.id === botId);
  return <Face name={row?.name ?? botId} {...(row?.body ? { body: row.body } : {})} color={row?.color || tokens.botPalette[0]} state="idle" size={tokens.size.faceSub} />;
}

function KindIcon({ hit }: { hit: Hit }) {
  let icon: ReactNode;
  if (hit.kind === "bot" && hit.botId) icon = <BotFace botId={hit.botId} />;
  else if (hit.kind === "ask") icon = <Face name={shell.cindro} color={tokens.botPalette[0]} state="idle" size={tokens.size.faceSub} />;
  else if (hit.kind !== "bot") icon = <svg {...ICON}>{PATHS[hit.kind]}</svg>;
  return (
    <span className={s.askOptionIcon} aria-hidden="true">
      {icon}
    </span>
  );
}

/** The title with the words that matched set apart. */
function Title({ title, q }: { title: string; q: string }) {
  const parts = splitMatch(title, q);
  if (!parts) return <>{title}</>;
  return (
    <>
      {parts[0]}
      <span className={s.askMatch}>{parts[1]}</span>
      {parts[2]}
    </>
  );
}

interface OptionProps {
  hit: Hit;
  q: string;
  optionId: string;
  active: boolean;
  wide: boolean;
  bottom: boolean;
  onPick: () => void;
  onHover: () => void;
}

function Option({ hit, q, optionId, active, wide, bottom, onPick, onHover }: OptionProps) {
  const ask = hit.kind === "ask";
  const base = ask ? (bottom ? `${s.askCindro} ${s.askCindroTop}` : s.askCindro) : s.askOption;
  const detail = hit.detail ? (ask ? t.quoted(hit.detail) : hit.detail) : "";
  // The name is said whole: the highlight splits the title into pieces.
  const name = detail ? `${hit.title} ${detail}` : hit.title;
  return (
    <m.div
      layout="position"
      id={optionId}
      role="option"
      aria-selected={active}
      aria-label={name}
      data-kind={hit.kind}
      data-enter={t.enterKey}
      ref={active ? keepInView : undefined}
      className={wide ? `${base} ${s.askOptionWide}` : base}
      onClick={onPick}
      onPointerMove={onHover}
    >
      <KindIcon hit={hit} />
      <span className={s.askOptionTitle}>{ask ? hit.title : <Title title={hit.title} q={q} />}</span>
      {detail && <span className={s.askOptionDetail}>{detail}</span>}
    </m.div>
  );
}

/**
 * One group of rows. It eases in with the stagger, glides when a group above it arrives, and
 * fades out when it leaves; while it leaves it is hidden from the listbox and can't be picked.
 */
function ResultGroup({ labelId, title, index, still, children }: { labelId: string; title: string; index: number; still: boolean; children: ReactNode }) {
  const present = useIsPresent();
  return (
    <m.div
      layout="position"
      role="group"
      aria-labelledby={labelId}
      {...(present ? {} : { "aria-hidden": true, inert: true })}
      initial={{ opacity: 0, y: still ? 0 : tokens.space.s2 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, transition: reduced(motion.fade, still) }}
      transition={{ ...reduced(motion.card, still), delay: stagger(index) }}
    >
      <div id={present ? labelId : undefined} role="presentation" className={s.askGroupTitle}>
        {title}
      </div>
      {children}
    </m.div>
  );
}

function Caps({ k }: { k: AskKey }) {
  return (
    <dt className={s.askKeyCaps}>
      {k.caps.map((cap, i) => (
        <span key={cap} className={s.askKeyCaps}>
          {k.then && i > 0 && <span className={s.askKeyThen}>{t.then}</span>}
          <kbd className={s.askCap}>{cap}</kbd>
        </span>
      ))}
    </dt>
  );
}

/** The keys the app has, as keycaps in a grid; a phone shows none that need Ctrl. */
function Keys({ id, phone }: { id: string; phone: boolean }) {
  return (
    <section className={phone ? `${s.askKeys} ${s.askKeysBottom}` : s.askKeys} aria-label={t.keysTitle}>
      {t.keys.map((g) => {
        const keys = g.keys.filter((k) => !(phone && k.ctrl));
        if (keys.length === 0) return null;
        return (
          <div key={g.title} className={s.askKeyGroup}>
            <h3 id={`${id}-k-${g.title}`} className={s.askKeyGroupTitle}>{g.title}</h3>
            <dl className={s.askKeyGrid} aria-labelledby={`${id}-k-${g.title}`}>
              {keys.map((k) => (
                <div key={k.caps.join(" ")} className={s.askKeyRow}>
                  <Caps k={k} />
                  <dd className={s.askKeyDoes}>{k.does}</dd>
                </div>
              ))}
            </dl>
          </div>
        );
      })}
    </section>
  );
}

function AskDialog({ text, bottom, from, onClose, onPicked }: { text: string; bottom: boolean; from: RefObject<HTMLElement | null>; onClose: () => void; onPicked: () => void }) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState(false);
  const onKeyDown = useDialog({ ref, from, onClose, initial: () => input.current, returnFocus: () => !picked });
  const [q, setQ] = useState(text);
  const [active, setActive] = useState<string>();
  const words = q.trim();
  const keysOnly = words === "?";
  const { groups, coverage } = useAskSearch(keysOnly ? "" : q);
  const pick = useAskPick();
  const still = useReducedMotion();
  const shownGroups = keysOnly ? [] : groups;
  const askRow: Hit | undefined = words && !keysOnly ? { id: "ask", title: t.askCindro, detail: words, kind: "ask", pick: { kind: "ask", text: words } } : undefined;
  const rows = [...shownGroups.flatMap((g) => g.hits), ...(askRow ? [askRow] : [])];
  // The active row: the one moved to, else the first. It is kept by id, so a group that streams
  // in above it doesn't move the highlight (or what Enter opens).
  const at = Math.max(0, rows.findIndex((r) => r.id === active));
  const current = rows[at];
  if (current && current.id !== active) setActive(current.id);
  const optionId = (rowId: string) => domId(`${id}-o`, rowId);
  const listId = `${id}-list`;

  const run = (hit: Hit) => {
    if (!pick(hit.pick)) return;
    // Focus goes where the pick leads (a composer), not back to the ask bar.
    setPicked(true);
    onPicked();
  };
  const move = (step: number) => {
    const n = rows.length;
    if (n === 0) return;
    setActive(rows[(at + step + n) % n]?.id);
  };
  const onInputKey = (e: ReactKey<HTMLInputElement>) => {
    // An IME owns Enter and the arrows while it composes (WebKitGTK, Android: keyCode 229).
    if (isImeEnter(e.nativeEvent)) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      move(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      move(-1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (current) run(current);
    }
  };
  const option = (hit: Hit) => (
    <Option
      key={hit.id}
      hit={hit}
      q={words}
      wide={!bottom}
      bottom={bottom}
      optionId={optionId(hit.id)}
      active={hit.id === current?.id}
      onPick={() => { run(hit); }}
      onHover={() => { if (hit.id !== current?.id) setActive(hit.id); }}
    />
  );
  const resultsClass = [s.askResults, shownGroups.length > 0 && words ? s.askResultsFull : "", bottom ? s.askResultsBottom : ""].filter(Boolean).join(" ");

  return (
    <>
      <m.div className={s.scrim} onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={reduced(motion.card, still)} />
      <m.div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        className={bottom ? `${s.askDialog} ${s.askDialogBottom}` : s.askDialog}
        initial={GROW}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        // A pick goes forward: the card lifts away. Esc and the scrim shrink it back into the bar.
        exit="exit"
        variants={{ exit: (wasPicked: boolean) => (wasPicked ? { opacity: 0, y: -tokens.space.s2 } : GROW) }}
        transition={reduced(motion.card, still)}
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
          {...(current ? { "aria-activedescendant": optionId(current.id) } : {})}
          autoComplete="off"
          spellCheck={false}
          className={s.askInput}
          placeholder={shell.askPlaceholder}
          value={q}
          onChange={(e) => { setQ(e.target.value); setActive(undefined); }}
          onKeyDown={onInputKey}
        />
        {keysOnly ? (
          <Keys id={id} phone={bottom} />
        ) : (
          <>
            {rows.length > 0 && (
              <div id={listId} role="listbox" aria-label={t.results} className={resultsClass}>
                <AnimatePresence initial={false}>
                  {shownGroups.map((g, i) => (
                    <ResultGroup key={g.key} labelId={`${id}-g-${g.key}`} title={t.groups[g.key]} index={i} still={still}>
                      {g.hits.map((h) => option(h))}
                    </ResultGroup>
                  ))}
                </AnimatePresence>
                {askRow && option(askRow)}
              </div>
            )}
            {(coverage || !bottom) && (
              <div className={bottom ? `${s.askFooter} ${s.askFooterBottom}` : s.askFooter}>
                {coverage && <p className={s.askCoverage}>{coverage}</p>}
                {!bottom && <p className={s.askHint} aria-hidden="true">{t.hint}</p>}
              </div>
            )}
          </>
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
  const prefetch = usePrefetchAsk();
  const [picked, setPicked] = useState(false);
  const open = useRef(() => { ask.open(ask.value ?? ""); });
  useEffect(() => {
    open.current = () => {
      setPicked(false);
      ask.open(ask.value ?? "");
    };
  });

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
      onPointerEnter={prefetch}
      onFocus={prefetch}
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
        <AnimatePresence custom={picked}>
          {ask.value !== undefined && <AskDialog key="ask" text={ask.value} bottom={floating} from={opener} onClose={ask.close} onPicked={() => { setPicked(true); }} />}
        </AnimatePresence>
      </LayerPortal>
    </>
  );
}
