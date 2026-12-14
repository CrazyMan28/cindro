/**
 * Team (S03, DESIGN §6.4): the pinned faces row (one tab stop, arrows move, Alt+arrows reorder,
 * drag reorders: at once with a mouse, after a long-press on touch so a swipe scrolls), then one
 * chat row per bot with its live line and time, the needs-you glow and dot, its pin and the ✦
 * count of subagents working under it (nested below it in Detailed). The executive comes first,
 * then any bot that needs you. Hire a bot ends the list. Claims nothing before Core has spoken
 * (X9); offline it keeps what Core last said, marked with its age.
 */
import { Link, useNavigate } from "@tanstack/react-router";
import { Pin, Sparkle } from "lucide-react";
import { AnimatePresence, LayoutGroup, motion as m, Reorder, useDragControls } from "motion/react";
import {
  type KeyboardEvent,
  memo,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { pages, shell } from "../../copy/strings";
import { motion, reduced, stagger, wait } from "../../design/motion";
import { tokens } from "../../design/tokens";
import { ActivityLine } from "../../ui/ActivityLine";
import { Face } from "../../face/Face";
import { clientFaceState, toFaceState } from "../../face/faceState";
import { SharedFace } from "../../face/SharedFace";
import { Page, Ready } from "../../routes/pages";
import {
  type BotsQuery,
  type PinFailure,
  type PinOp,
  useBotActivity,
  useBotRows,
  useHireBot,
  useNeedsYouBots,
  useNudge,
  usePinnedRows,
  usePins,
  usePrefetchBot,
  useSecondNow,
  useSubagentTree,
  useTeamDetail,
  useWatchBots,
} from "../../services/bots";
import { useMinuteNow } from "../../services/home";
import { useReadiness } from "../../services/services";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { EXEC_BOT, elapsed } from "../../store/selectors/activity";
import { EmptyState } from "../../ui/EmptyState";
import { ErrorState } from "../../ui/ErrorState";
import { NeedsYouGlow } from "../../ui/NeedsYouGlow";
import { Skeleton } from "../../ui/Skeleton";
import * as s from "./bots.css";
import { ago, type BotRow, higherState, moveBy, PIN_CAP, samePins, sortRows, type SubagentNode, togglePin } from "./model";

const copy = pages.team;

/** Core's face state, "working" while the bot's chat or work runs here, offline when Core is gone. */
const liveState = (row: BotRow, working: boolean, offline: boolean) =>
  clientFaceState(working ? higherState(toFaceState(row.faceState), "working") : row.faceState, { offline });

const NO_ROWS: BotRow[] = [];
const NO_SUBS: SubagentNode[] = [];

export function BotsIndex() {
  const bots = useBotRows();
  return (
    <Page title={copy.title} lede={copy.lede}>
      <Ready kept={bots.rows ? { updatedAt: bots.updatedAt } : undefined}>
        <Team bots={bots} />
      </Ready>
    </Page>
  );
}

function Team({ bots }: { bots: BotsQuery }) {
  const { rows, failed, retry } = bots;
  const ready = useReadiness() === "ready";
  const pins = usePins(rows);
  const detail = useTeamDetail();
  const needs = useNeedsYouBots(rows);
  const tree = useSubagentTree(rows ?? NO_ROWS);
  useWatchBots(rows);
  const sorted = useMemo(() => (rows ? sortRows(rows, needs) : undefined), [rows, needs]);
  const pinned = usePinnedRows(rows ?? NO_ROWS, pins.pins);
  if (!sorted) {
    if (failed) return <ErrorState what={copy.loadFailed} why={copy.loadFailedWhy} action={{ label: copy.tryAgain, onClick: retry }} />;
    return <Skeleton loading onRetry={retry}>{null}</Skeleton>;
  }
  const onlyExec = sorted.length > 0 && sorted.every((r) => r.kind === "executive");
  const canPin = ready && pins.pins !== undefined;
  const facesFailure = pins.failure?.origin === "faces" ? pins.failure : undefined;
  return (
    <LayoutGroup>
      <AnimatePresence mode="wait" initial={false}>
        {pins.loadFailed ? (
          <Shift key="pins-failed">
            <p role="alert" className={s.alert}>
              <span>{copy.pinsLoadFailed}</span>
              <button type="button" className={s.retry} onClick={pins.reload}>{copy.tryAgain}</button>
            </p>
          </Shift>
        ) : pinned.length > 0 ? (
          <Shift key="faces">
            <FacesRow pinned={pinned} save={pins.save} disabled={!canPin} failure={facesFailure} retry={pins.retry} />
          </Shift>
        ) : pins.pins !== undefined && sorted.length > 1 ? (
          <Shift key="hint">
            <div className={s.slotRow}>
              <span className={s.slot} aria-hidden="true">
                <Pin size={tokens.size.glyph} strokeWidth={tokens.size.iconStroke} />
              </span>
              <p className={s.hint}>{copy.pinHint}</p>
            </div>
          </Shift>
        ) : null}
      </AnimatePresence>
      {sorted.length === 0 && <p className={s.hint}>{copy.noOne}</p>}
      <ChatList
        rows={sorted}
        pins={pins.pins}
        save={pins.save}
        canPin={canPin}
        failure={pins.failure}
        retry={pins.retry}
        detailed={detail === "detailed"}
        byBot={tree.byBot}
        count={tree.count}
        orphans={tree.orphans}
        onlyExec={onlyExec}
      />
    </LayoutGroup>
  );
}

/** A block of Team that moves when what is above it changes (pins appearing, a message). */
function Shift({ children }: { children: ReactNode }) {
  const reducedMotion = useReducedMotion();
  return (
    <m.div
      layout={reducedMotion ? false : "position"}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: reduced(motion.exit, reducedMotion) }}
      transition={reduced(motion.card, reducedMotion)}
    >
      {children}
    </m.div>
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

/** `order`'s ids first, in that order, then the rest of `pins` as they were. */
const reorderTo = (order: readonly string[]): PinOp => (pins) => [...order.filter((id) => pins.includes(id)), ...pins.filter((id) => !order.includes(id))];

interface Drag {
  id: string;
  /** The order when the drag began (a refused or unchanged drag goes back to it). */
  from: string[];
  x: number;
  y: number;
  touch: boolean;
  started: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
  start: (e: PointerEvent | ReactPointerEvent) => void;
}

interface FacesProps {
  pinned: BotRow[];
  save: (op: PinOp, origin: string) => void;
  disabled: boolean;
  failure: PinFailure | undefined;
  retry: () => void;
}

function FacesRow({ pinned, save, disabled, failure, retry }: FacesProps) {
  const ref = useRef<HTMLDivElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const reducedMotion = useReducedMotion();
  useNudge(wrap, failure?.at, reducedMotion);
  const [focused, setFocused] = useState(0);
  const [preview, setPreview] = useState<string[] | null>(null);
  const [said, setSaid] = useState("");
  const [edges, setEdges] = useState({ start: false, end: false });
  const drag = useRef<Drag | null>(null);
  const swallowClick = useRef(false);
  const ids = pinned.map((r) => r.id);
  const byId = new Map(pinned.map((r) => [r.id, r]));
  const order = preview ?? ids;
  const shown = order.flatMap((id) => byId.get(id) ?? []);
  const current = Math.min(focused, shown.length - 1);
  const buttons = () => [...(ref.current?.querySelectorAll<HTMLElement>("button[data-face]") ?? [])];
  const focusFace = (id: string) => {
    // React may move the focused node to reorder; put focus back on the face that moved.
    requestAnimationFrame(() => { ref.current?.querySelector<HTMLElement>(`button[data-face="${CSS.escape(id)}"]`)?.focus(); });
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const id = (document.activeElement as HTMLElement | null)?.dataset.face;
    if (e.altKey && id && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault();
      if (disabled) return;
      const delta = e.key === "ArrowRight" ? 1 : -1;
      const next = moveBy(ids, id, delta);
      if (samePins(next, ids)) return;
      save((p) => moveBy(p, id, delta), "faces");
      const at = next.indexOf(id);
      setFocused(at);
      setSaid(copy.moved(byId.get(id)?.name ?? id, at + 1, next.length));
      focusFace(id);
      return;
    }
    const to = rove(e, buttons(), "ArrowLeft", "ArrowRight");
    if (to !== undefined) setFocused(to);
  };

  // The edge fades say there is more to scroll to; a vertical wheel scrolls the row sideways.
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const start = el.scrollLeft > 0;
    const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setEdges((e) => (e.start === start && e.end === end ? e : { start, end }));
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    measure();
    const onWheel = (e: WheelEvent) => {
      if (e.deltaX !== 0 || e.deltaY === 0 || el.scrollWidth <= el.clientWidth) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    // Once a long-press has started a drag, the finger moves the face, not the row.
    const onTouchMove = (e: TouchEvent) => {
      if (drag.current?.started) e.preventDefault();
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    window.addEventListener("resize", measure);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("resize", measure);
    };
  }, [measure]);
  useEffect(measure, [measure, pinned.length]);

  // A drag: begins after a few pixels with a mouse, or after a long-press on touch; ends on
  // pointerup. Only a changed order is saved, and the click that ends it never opens the bot.
  const end = useCallback(() => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    clearTimeout(d.timer);
    if (!d.started) return;
    swallowClick.current = true;
    setPreview((p) => {
      if (p && !samePins(p, d.from)) save(reorderTo(p), "faces");
      return null;
    });
  }, [save]);
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const d = drag.current;
      if (!d || d.started) return;
      const far = Math.hypot(e.clientX - d.x, e.clientY - d.y) > tokens.size.dragSlop;
      if (!far) return;
      if (d.touch) {
        // Moved before the long-press: a scroll, not a drag.
        clearTimeout(d.timer);
        drag.current = null;
        return;
      }
      d.started = true;
      d.start(e);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
  }, [end]);
  const begin = (id: string, e: ReactPointerEvent, start: Drag["start"]) => {
    swallowClick.current = false;
    if (disabled || e.button !== 0) return;
    const touch = e.pointerType !== "mouse";
    const d: Drag = { id, from: ids, x: e.clientX, y: e.clientY, touch, started: false, timer: undefined, start };
    if (touch) {
      const native = e.nativeEvent;
      d.timer = setTimeout(() => {
        if (drag.current !== d) return;
        d.started = true;
        start(native);
      }, wait("dragPress"));
    }
    drag.current = d;
  };
  const onClickCapture = (e: ReactMouseEvent) => {
    if (!swallowClick.current) return;
    swallowClick.current = false;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div ref={wrap} className={s.facesWrap}>
      <Reorder.Group
        as="div"
        axis="x"
        ref={ref}
        role="toolbar"
        aria-label={copy.pinned}
        aria-orientation="horizontal"
        className={s.faces}
        data-fade-start={edges.start ? "" : undefined}
        data-fade-end={edges.end ? "" : undefined}
        values={order}
        layoutScroll
        onReorder={(next: string[]) => { setPreview(next); }}
        onKeyDown={onKeyDown}
        onScroll={measure}
        onClickCapture={onClickCapture}
        onContextMenu={(e: ReactMouseEvent) => { if (drag.current?.started) e.preventDefault(); }}
      >
        <AnimatePresence initial={false}>
          {shown.map((r, i) => (
            <PinnedFace
              key={r.id}
              row={r}
              tabbable={i === current}
              keys={disabled ? undefined : copy.moveKeys}
              reducedMotion={reducedMotion}
              onFocus={(el) => {
                setFocused(i);
                el.scrollIntoView({ inline: "nearest", block: "nearest", behavior: reducedMotion ? "auto" : "smooth" });
              }}
              onPress={begin}
            />
          ))}
        </AnimatePresence>
      </Reorder.Group>
      <p className={s.srOnly} aria-live="polite">{said}</p>
      {failure && <PinAlert failure={failure} retry={retry} />}
    </div>
  );
}

interface FaceProps {
  row: BotRow;
  tabbable: boolean;
  keys: string | undefined;
  reducedMotion: boolean;
  onFocus: (el: HTMLElement) => void;
  onPress: (id: string, e: ReactPointerEvent, start: Drag["start"]) => void;
}

function PinnedFace({ row, tabbable, keys, reducedMotion, onFocus, onPress }: FaceProps) {
  const prefetch = usePrefetchBot(row);
  const navigate = useNavigate();
  const controls = useDragControls();
  const act = useBotActivity(row.id, row.sessionId);
  const offline = useReadiness() === "offline";
  const doing = useId();
  const state = liveState(row, act.working, offline);
  const from = reducedMotion ? { opacity: 0 } : { opacity: 0, scale: tokens.motion.pressScale };
  return (
    <Reorder.Item
      as="div"
      value={row.id}
      className={s.faceItem}
      tabIndex={-1}
      dragListener={false}
      dragControls={controls}
      initial={from}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, transition: reduced(motion.exit, reducedMotion) }}
      transition={reduced(motion.card, reducedMotion)}
    >
      <button
        type="button"
        data-face={row.id}
        tabIndex={tabbable ? 0 : -1}
        aria-label={copy.open(row.name)}
        aria-describedby={act.text ? doing : undefined}
        aria-keyshortcuts={keys}
        className={s.face}
        onFocus={(e) => { onFocus(e.currentTarget); prefetch.onFocus(); }}
        onBlur={prefetch.onBlur}
        onClick={() => { void navigate({ to: "/team/$botId", params: { botId: row.id } }); }}
        onPointerEnter={prefetch.onPointerEnter}
        onPointerLeave={prefetch.onPointerLeave}
        onPointerDown={(e) => {
          prefetch.onPointerDown();
          onPress(row.id, e, (ev) => { controls.start(ev); });
        }}
      >
        <NeedsYouGlow on={act.needsYou}>
          <span aria-hidden="true" className={s.faceArt}>
            <SharedFace botId={row.id}>
              <Face name={row.name} body={row.body} color={row.color || tokens.botPalette[0]} state={state} activity={act.text} size={tokens.size.facePin} botId={row.id} />
            </SharedFace>
          </span>
        </NeedsYouGlow>
        <span aria-hidden="true" className={s.faceName}>{row.name}</span>
        {act.text && <span id={doing} hidden>{act.text}</span>}
      </button>
    </Reorder.Item>
  );
}

/** A refused pin change, said next to the control it came from, with the reason and Try again. */
function PinAlert({ failure, retry, onRetry }: { failure: PinFailure; retry: () => void; onRetry?: () => void }) {
  const reducedMotion = useReducedMotion();
  return (
    <m.p role="alert" className={s.alert} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={reduced(motion.card, reducedMotion)}>
      <span>
        {copy.pinsFailed}
        {failure.reason && copy.because(failure.reason)}
      </span>
      <button
        type="button"
        className={s.retry}
        onClick={() => {
          retry();
          onRetry?.();
        }}
      >
        {copy.tryAgain}
      </button>
    </m.p>
  );
}

interface ListProps {
  rows: BotRow[];
  pins: string[] | undefined;
  save: (op: PinOp, origin: string) => void;
  canPin: boolean;
  failure: PinFailure | undefined;
  retry: () => void;
  detailed: boolean;
  byBot: Record<string, SubagentNode[]>;
  count: Record<string, number>;
  orphans: SubagentNode[];
  onlyExec: boolean;
}

function ChatList({ rows, pins, save, canPin, failure, retry, detailed, byBot, count, orphans, onlyExec }: ListProps) {
  const exec = rows.find((r) => r.kind === "executive");
  const { hire, busy } = useHireBot(exec?.name ?? shell.cindro);
  const reducedMotion = useReducedMotion();
  const ref = useRef<HTMLUListElement>(null);
  const hintId = useId();
  const full = (pins?.length ?? 0) >= PIN_CAP;
  // Rows stagger in when the list first appears; later arrivals come at once.
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => { setEntered(true); });
    return () => { clearTimeout(t); };
  }, []);
  const onKeyDown = (e: KeyboardEvent) => {
    rove(e, [...(ref.current?.querySelectorAll<HTMLElement>("a[data-row]") ?? [])], "ArrowUp", "ArrowDown");
  };
  return (
    <>
      <ul ref={ref} className={s.list} aria-label={copy.chats} onKeyDown={onKeyDown}>
        <AnimatePresence>
          {rows.map((r, i) => (
            <ChatRow
              key={r.id}
              row={r}
              index={entered ? -1 : i}
              pinned={pins?.includes(r.id) ?? false}
              pinDisabled={!canPin || (full && !(pins?.includes(r.id) ?? false))}
              pinFull={full}
              save={save}
              failure={failure?.origin === r.id ? failure : undefined}
              retry={retry}
              subs={detailed ? (byBot[r.id] ?? NO_SUBS) : NO_SUBS}
              count={count[r.id] ?? 0}
            />
          ))}
          {detailed && orphans.length > 0 && (
            <Appear key="orphans" index={entered ? -1 : rows.length}>
              <div className={s.groupHead}>
                <h3 id={hintId} className={s.groupTitle}>{copy.otherHelpers}</h3>
              </div>
              <Subagents nodes={orphans} labelledBy={hintId} />
            </Appear>
          )}
          {!onlyExec && (
            <m.li key="hire" layout={reducedMotion ? false : "position"} className={s.item} transition={reduced(motion.card, reducedMotion)}>
              <HireTile hire={hire} busy={busy} />
            </m.li>
          )}
        </AnimatePresence>
      </ul>
      {onlyExec && <EmptyState title={copy.onlyExec} body={copy.onlyExecBody} action={{ label: copy.hire, onClick: hire }} />}
    </>
  );
}

function HireTile({ hire, busy }: { hire: () => void; busy: boolean }) {
  const hint = useId();
  return (
    <button type="button" className={s.hire} onClick={hire} aria-label={copy.hire} aria-describedby={hint} aria-busy={busy || undefined} disabled={busy}>
      <span className={s.ghost} aria-hidden="true" />
      <span className={s.who}>
        <span className={s.hireName}>{copy.hire}</span>
        <span id={hint} className={s.line}>{copy.hireHint}</span>
      </span>
    </button>
  );
}

/**
 * A list item that fades in and moves (never scales: `layout="position"`) as Core's lists
 * change. `index` staggers a first appearance (-1: at once). Exits fade in 150 ms (DESIGN §7.3).
 * Reduced motion: fades only, nothing moves.
 */
function Appear({ label, index, children }: { label?: string; index: number; children: ReactNode }) {
  const reducedMotion = useReducedMotion();
  const from = reducedMotion ? { opacity: 0 } : { opacity: 0, y: -tokens.space.s2 };
  const enter = reducedMotion ? motion.fade : { ...motion.card, delay: index >= 0 ? stagger(index) : 0 };
  return (
    <m.li
      layout={reducedMotion ? false : "position"}
      className={s.item}
      aria-label={label}
      initial={from}
      animate={{ opacity: 1, y: 0, transition: enter }}
      exit={{ opacity: 0, transition: reduced(motion.exit, reducedMotion) }}
      transition={reduced(motion.card, reducedMotion)}
    >
      {children}
    </m.li>
  );
}

interface RowProps {
  row: BotRow;
  index: number;
  pinned: boolean;
  pinDisabled: boolean;
  pinFull: boolean;
  save: (op: PinOp, origin: string) => void;
  failure: PinFailure | undefined;
  retry: () => void;
  subs: SubagentNode[];
  count: number;
}

const ChatRow = memo(function ChatRow({ row, index, pinned, pinDisabled, pinFull, save, failure, retry, subs, count }: RowProps) {
  const prefetch = usePrefetchBot(row);
  const act = useBotActivity(row.id, row.sessionId);
  const offline = useReadiness() === "offline";
  const reducedMotion = useReducedMotion();
  const pinRef = useRef<HTMLButtonElement>(null);
  useNudge(pinRef, failure?.at, reducedMotion);
  const fullId = useId();
  const minuteNow = useMinuteNow(act.lastAt !== undefined);
  const said = act.text || act.last;
  const when = !act.text && act.lastAt !== undefined ? ago(act.lastAt, minuteNow) : "";
  const state = liveState(row, act.working, offline);
  const name = copy.rowLabel([row.name, said, count > 0 ? copy.helpersLabel(count) : "", act.needsYou ? copy.needsYou : ""]);
  return (
    <Appear label={row.name} index={index}>
      <div className={s.row} data-row-sid={row.sessionId}>
        <Link to="/team/$botId" params={{ botId: row.id }} data-row="" aria-label={name} className={s.open} {...prefetch}>
          <NeedsYouGlow on={act.needsYou}>
            <span aria-hidden="true" className={s.faceArt}>
              {/* A pinned bot's face above carries the shared id; only one copy may. */}
              <SharedFace botId={row.id} shared={!pinned}>
                <Face name={row.name} body={row.body} color={row.color || tokens.botPalette[0]} state={state} activity={act.text} size={tokens.size.faceRow} botId={row.id} />
              </SharedFace>
            </span>
          </NeedsYouGlow>
          <span className={s.who} aria-hidden="true">
            <span className={s.name}>{row.name}</span>
            <span className={s.line} data-needs={act.needsYou ? "true" : undefined}>{act.text ? <ActivityLine text={act.text} needsYou={act.needsYou} /> : said}</span>
          </span>
          <span className={s.tail} aria-hidden="true">
            {when && <span className={s.time}>{when}</span>}
            {count > 0 && (
              <span className={s.badge}>
                <Sparkle size={tokens.size.spark} strokeWidth={tokens.size.iconStroke} fill="currentColor" />
                {copy.helpers(count)}
              </span>
            )}
            {act.needsYou && <span className={s.needs} />}
          </span>
          {count > 0 && <span className={s.srOnly}>{copy.helpersLabel(count)}</span>}
        </Link>
        <button
          ref={pinRef}
          type="button"
          className={s.pin}
          aria-label={copy.pin(row.name)}
          aria-pressed={pinned}
          aria-describedby={pinFull && pinDisabled && !pinned ? fullId : undefined}
          disabled={pinDisabled}
          data-pinned={pinned ? "" : undefined}
          onClick={() => { save((p) => togglePin(p, row.id), row.id); }}
        >
          <Pin size={tokens.size.glyph} strokeWidth={tokens.size.iconStroke} fill={pinned ? "currentColor" : "none"} aria-hidden="true" />
        </button>
        {pinFull && !pinned && <span id={fullId} className={s.srOnly}>{copy.pinFull}</span>}
      </div>
      {failure && <PinAlert failure={failure} retry={retry} onRetry={() => { pinRef.current?.focus(); }} />}
      <Subagents nodes={subs} />
    </Appear>
  );
});

/**
 * Always rendered (empty when there are none), so its presence outlives its items: the first
 * subagent fades in and the last fades out instead of snapping. Named only while it has some.
 */
function Subagents({ nodes, labelledBy }: { nodes: SubagentNode[]; labelledBy?: string }) {
  const named = nodes.length > 0;
  return (
    <ul className={s.subs} aria-label={named && !labelledBy ? copy.subagents : undefined} aria-labelledby={named ? labelledBy : undefined}>
      <AnimatePresence initial={false}>
        {nodes.map((n) => (
          <Appear key={n.id} label={n.title} index={-1}>
            <SubagentRow node={n} />
            <Subagents nodes={n.children} />
          </Appear>
        ))}
      </AnimatePresence>
    </ul>
  );
}

function SubagentRow({ node }: { node: SubagentNode }) {
  const now = useSecondNow(node.created !== undefined);
  const time = node.created !== undefined ? elapsed(now - node.created) : "";
  return (
    <Link to="/team/$botId/s/$sessionId" params={{ botId: node.botId ?? EXEC_BOT, sessionId: node.id }} className={s.sub}>
      <span className={s.spark} aria-hidden="true">
        <Sparkle size={tokens.size.spark} strokeWidth={tokens.size.iconStroke} fill="currentColor" />
      </span>
      <span className={s.subTitle}>{node.title}</span>
      {time && <span className={s.time}>{time}</span>}
    </Link>
  );
}
