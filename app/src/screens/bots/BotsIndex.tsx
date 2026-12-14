/**
 * Team (S03, DESIGN §6.4): the pinned faces row (one tab stop, arrows move, Alt+arrows reorder,
 * drag reorders), then one chat row per bot with its live line, the amber dot when it needs
 * you, its pin and the ✦ count of subagents working under it, nested below it. Hire a bot ends
 * the list. Claims nothing before Core has spoken (X9): it sits behind the same Ready gate.
 */
import { Link, useNavigate } from "@tanstack/react-router";
import { AnimatePresence, motion as m, Reorder } from "motion/react";
import { type KeyboardEvent, type ReactNode, useId, useRef, useState } from "react";
import { pages } from "../../copy/strings";
import { motion, reduced } from "../../design/motion";
import { tokens } from "../../design/tokens";
import { Face } from "../../face/Face";
import { SharedFace } from "../../face/SharedFace";
import { Page, Ready } from "../../routes/pages";
import {
  useBotActivity,
  useBotRows,
  useHireBot,
  usePins,
  usePinSaver,
  usePrefetchBot,
  useSubagentTree,
  type PinSaver,
} from "../../services/bots";
import { useReducedMotion } from "../../shell/useReducedMotion";
import * as s from "./bots.css";
import { type BotRow, movePin, pinnedFaces, type SubagentNode, togglePin } from "./model";

const copy = pages.team;

export function BotsIndex() {
  return (
    <Page title={copy.title} lede={copy.lede}>
      <Ready>
        <Team />
      </Ready>
    </Page>
  );
}

function Team() {
  const rows = useBotRows();
  const pins = usePins();
  const saver = usePinSaver();
  const tree = useSubagentTree(rows ?? []);
  if (!rows) return null;
  const pinned = pinnedFaces(rows, pins);
  const onlyExec = rows.length > 0 && rows.every((r) => r.kind === "executive");
  return (
    <>
      {pinned.length > 0 ? <FacesRow pinned={pinned} pins={pins} saver={saver} /> : <p className={s.hint}>{copy.pinHint}</p>}
      {saver.failed && (
        <p role="alert" className={s.alert}>
          <span>{copy.pinsFailed}</span>
          <button type="button" className={s.retry} onClick={saver.retry}>{copy.tryAgain}</button>
        </p>
      )}
      {onlyExec && <p className={s.hint}>{copy.onlyExec}</p>}
      {rows.length === 0 && <p className={s.hint}>{copy.noOne}</p>}
      <ChatList rows={rows} pins={pins} saver={saver} byBot={tree.byBot} count={tree.count} orphans={tree.orphans} />
    </>
  );
}

/** Moves focus among `items` with the arrow keys, Home and End; returns the index it landed on. */
function rove(e: KeyboardEvent, items: HTMLElement[], prev: string, next: string): number | undefined {
  const at = items.indexOf(document.activeElement as HTMLElement);
  if (at < 0) return undefined;
  const to =
    e.key === next ? (at + 1) % items.length
    : e.key === prev ? (at - 1 + items.length) % items.length
    : e.key === "Home" ? 0
    : e.key === "End" ? items.length - 1
    : undefined;
  if (to === undefined) return undefined;
  e.preventDefault();
  items[to]?.focus();
  return to;
}

function FacesRow({ pinned, pins, saver }: { pinned: BotRow[]; pins: string[]; saver: PinSaver }) {
  const ref = useRef<HTMLUListElement>(null);
  const [focused, setFocused] = useState(0);
  const order = pinned.map((r) => r.id);
  const current = Math.min(focused, pinned.length - 1);
  const buttons = () => [...(ref.current?.querySelectorAll<HTMLElement>("button[data-face]") ?? [])];
  const onKeyDown = (e: KeyboardEvent) => {
    const id = (document.activeElement as HTMLElement | null)?.dataset.face;
    if (e.altKey && id && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault();
      const next = movePin(pins, id, pins.indexOf(id) + (e.key === "ArrowRight" ? 1 : -1));
      saver.save(next);
      setFocused(pinnedFaces(pinned, next).findIndex((r) => r.id === id));
      // React may move the focused node to reorder; put focus back on the face that moved.
      requestAnimationFrame(() => { ref.current?.querySelector<HTMLElement>(`button[data-face="${CSS.escape(id)}"]`)?.focus(); });
      return;
    }
    const to = rove(e, buttons(), "ArrowLeft", "ArrowRight");
    if (to !== undefined) setFocused(to);
  };
  return (
    <Reorder.Group
      as="ul"
      axis="x"
      ref={ref}
      role="toolbar"
      aria-label={copy.pinned}
      aria-orientation="horizontal"
      className={s.faces}
      values={order}
      onReorder={(next: string[]) => { saver.preview([...next, ...pins.filter((p) => !next.includes(p))]); }}
      onKeyDown={onKeyDown}
    >
      {pinned.map((r, i) => (
        <PinnedFace key={r.id} row={r} tabbable={i === current} onFocus={() => { setFocused(i); }} onDrop={saver.commit} />
      ))}
    </Reorder.Group>
  );
}

function PinnedFace({ row, tabbable, onFocus, onDrop }: { row: BotRow; tabbable: boolean; onFocus: () => void; onDrop: () => void }) {
  const prefetch = usePrefetchBot(row);
  const navigate = useNavigate();
  const { text } = useBotActivity(row.id, row.sessionId);
  const doing = useId();
  return (
    <Reorder.Item as="li" value={row.id} className={s.faceItem} onDragEnd={onDrop}>
      <button
        type="button"
        data-face={row.id}
        tabIndex={tabbable ? 0 : -1}
        aria-label={copy.open(row.name)}
        aria-describedby={text ? doing : undefined}
        className={s.face}
        onFocus={onFocus}
        onClick={() => { void navigate({ to: "/team/$botId", params: { botId: row.id } }); }}
        {...prefetch}
      >
        <SharedFace botId={row.id}>
          <Face name={row.name} body={row.body} color={row.color || tokens.botPalette[0]} state="idle" size={tokens.size.facePin} botId={row.id} />
        </SharedFace>
        <span aria-hidden="true">{row.name}</span>
        {text && <span id={doing} hidden>{text}</span>}
      </button>
    </Reorder.Item>
  );
}

interface ListProps {
  rows: BotRow[];
  pins: string[];
  saver: PinSaver;
  byBot: Record<string, SubagentNode[]>;
  count: Record<string, number>;
  orphans: SubagentNode[];
}

function ChatList({ rows, pins, saver, byBot, count, orphans }: ListProps) {
  const hire = useHireBot();
  const ref = useRef<HTMLUListElement>(null);
  const onKeyDown = (e: KeyboardEvent) => {
    rove(e, [...(ref.current?.querySelectorAll<HTMLElement>("a[data-row]") ?? [])], "ArrowUp", "ArrowDown");
  };
  return (
    <ul ref={ref} className={s.list} aria-label={copy.chats} onKeyDown={onKeyDown}>
      <AnimatePresence initial={false}>
        {rows.map((r) => (
          <ChatRow
            key={r.id}
            row={r}
            pinned={pins.includes(r.id)}
            onPin={() => { saver.save(togglePin(pins, r.id)); }}
            subs={byBot[r.id] ?? []}
            count={count[r.id]}
          />
        ))}
        {orphans.length > 0 && (
          <Appear key="orphans" label={copy.subagents}>
            <Subagents nodes={orphans} />
          </Appear>
        )}
      </AnimatePresence>
      <li className={s.item}>
        <button type="button" className={s.hire} onClick={hire}>
          <span className={s.plus} aria-hidden="true">+</span>
          {copy.hire}
        </button>
      </li>
    </ul>
  );
}

/** A list item that fades in and out as Core's lists change (never on first paint). */
function Appear({ label, children }: { label: string; children: ReactNode }) {
  const reducedMotion = useReducedMotion();
  const from = reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 };
  return (
    <m.li layout={!reducedMotion} className={s.item} aria-label={label} initial={from} animate={{ opacity: 1, y: 0 }} exit={from} transition={reduced(motion.card, reducedMotion)}>
      {children}
    </m.li>
  );
}

function ChatRow({ row, pinned, onPin, subs, count }: { row: BotRow; pinned: boolean; onPin: () => void; subs: SubagentNode[]; count: number | undefined }) {
  const prefetch = usePrefetchBot(row);
  const { text, needsYou, last } = useBotActivity(row.id, row.sessionId);
  const said = text || last || copy.idle;
  return (
    <Appear label={row.name}>
      <div className={s.row}>
        <Link to="/team/$botId" params={{ botId: row.id }} data-row="" className={s.open} {...prefetch}>
          {/* A pinned bot's face above carries the shared id; only one copy may. */}
          <SharedFace botId={row.id} shared={!pinned}>
            <Face name={row.name} body={row.body} color={row.color || tokens.botPalette[0]} state="idle" activity={text} size={tokens.size.faceRow} botId={row.id} />
          </SharedFace>
          <span className={s.who}>
            <span className={s.name}>{row.name}</span>
            <span className={s.line} data-needs={needsYou ? "true" : undefined}>{said}</span>
          </span>
          <span className={s.tail}>
            {count !== undefined && count > 0 && <span className={s.badge} title={copy.helpersLabel(count)}>{copy.helpers(count)}</span>}
            {needsYou && <span className={s.needs} role="img" aria-label={copy.needsYou} />}
          </span>
        </Link>
        <button type="button" className={s.pin} aria-label={copy.pin(row.name)} aria-pressed={pinned} onClick={onPin}>
          <PinGlyph filled={pinned} />
        </button>
      </div>
      {subs.length > 0 && <Subagents nodes={subs} />}
    </Appear>
  );
}

function Subagents({ nodes }: { nodes: SubagentNode[] }) {
  return (
    <ul className={s.subs} aria-label={copy.subagents}>
      <AnimatePresence initial={false}>
        {nodes.map((n) => (
          <Appear key={n.id} label={n.title}>
            <div className={s.sub}>
              <span className={s.spark} aria-hidden="true">✦</span>
              <span>{n.title}</span>
            </div>
            {n.children.length > 0 && <Subagents nodes={n.children} />}
          </Appear>
        ))}
      </AnimatePresence>
    </ul>
  );
}

function PinGlyph({ filled }: { filled: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 3h6l-1 6 4 4H6l4-4-1-6ZM12 13v8" />
    </svg>
  );
}
