/**
 * A bot's panel (S08, DESIGN §6.6): its head (face, name, role, line, Pin/Unpin) over four tabs,
 * Activity, Tasks, Library and How it works (P02). On a bot's page it is the side slot; on medium
 * and compact the header face opens it as a sheet (`?panel=`) with the same head. On compact it is
 * a bottom sheet that rises from the bottom edge at half height and is dragged (or its handle
 * pressed) to 92%. The tab each bot shows is kept while the app runs, in the column and the sheet
 * alike; a Settings row opens How it works on one part (`?row=setup:<part>`).
 */
import { useParams, useSearch } from "@tanstack/react-router";
import { AnimatePresence, motion as m, type PanInfo, useDragControls } from "motion/react";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { panel as t, shell } from "../../copy/strings";
import { growFrom as GROW, motion } from "../../design/motion";
import { tokens } from "../../design/tokens";
import { Face, type FaceHandle } from "../../face/Face";
import { clientFaceState } from "../../face/faceState";
import { useActivityLine, useBotName, useBotRows, usePins } from "../../services/bots";
import { useChatSession, useSession } from "../../services/chat";
import { type PanelTab, useFocusHead, usePanel, usePanelTab } from "../../services/panel";
import { type AppSearch, setupPartOf } from "../../routes/search";
import { useConnection, useToasts } from "../../services/services";
import { useDialog } from "../../shell/dialog";
import { LayerPortal } from "../../shell/LayerPortal";
import * as sh from "../../shell/shell.css";
import { useUrlLayer } from "../../shell/urlLayer";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { ActivityTab } from "./ActivityTab";
import { HowItWorksTab } from "./howitworks/HowItWorksTab";
import { LibraryTab } from "./LibraryTab";
import * as s from "./panel.css";
import { TasksTab } from "./TasksTab";

const TABS: readonly PanelTab[] = ["activity", "tasks", "library", "setup"];
/** How far a drag on the compact sheet's handle goes before it changes height. */
const SNAP = tokens.size.control;

function CloseButton({ onClose }: { onClose: () => void }) {
  return (
    <button type="button" className={sh.iconButton} aria-label={shell.close} onClick={onClose}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <path d="M6 6l12 12M18 6 6 18" />
      </svg>
    </button>
  );
}

/** The head: face (a press plays a trick), name, role, line, and Pin/Unpin; on a sheet, Close. */
function Head({ botId, name, headingId, onClose }: { botId: string; name: string; headingId: string; onClose?: () => void }) {
  const rows = useBotRows().rows;
  const row = rows?.find((r) => r.id === botId);
  const panel = usePanel(botId).data;
  const identity = (panel?.bot.identity ?? {}) as Record<string, unknown>;
  const role = typeof identity.personality === "string" ? identity.personality : "";
  const sid = useChatSession(botId, undefined).sid;
  const working = useSession(sid)?.working === true;
  const { line } = useActivityLine(botId);
  const { state } = useConnection();
  // S07's pin engine (S03): shown at once, one save at a time, a refusal rolls back to Core's pins.
  const pins = usePins(rows);
  const { show } = useToasts();
  const pinned = pins.pins?.includes(botId) === true;
  const face = useRef<FaceHandle>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const retry = useRef(pins.retry);
  useEffect(() => { retry.current = pins.retry; });
  // Each refusal is a fresh `failure` (its own time), so each one says so once.
  useEffect(() => {
    if (pins.failure) show(t.pinFailed, { label: t.tryAgain, run: () => { retry.current(); } });
  }, [pins.failure, show]);
  // The sheet closed because the window grew: its focus moves here, not to the page.
  const { wanted, done } = useFocusHead();
  useEffect(() => {
    if (onClose || !wanted) return;
    heading.current?.focus();
    done();
  }, [onClose, wanted, done]);
  const faceState = clientFaceState(working ? "working" : (row?.faceState ?? "idle"), { offline: state !== "connected" });
  return (
    <div className={s.head}>
      <button
        type="button"
        className={s.faceButton}
        aria-label={t.sayHi(name)}
        // A pointer press reaches the face, which plays its own trick; a key press plays one here.
        onClick={(e) => { if (e.detail === 0) face.current?.play("hop"); }}
      >
        <Face name={name} {...(row?.body ? { body: row.body } : {})} color={row?.color ?? tokens.color.mut} state={faceState} activity={line} size={tokens.size.facePanel} botId={botId} handle={face} />
      </button>
      <h2 ref={heading} id={headingId} tabIndex={-1} className={s.name}>{name}</h2>
      {role && <p className={s.role}>{role}</p>}
      <span className={s.line}>{line || t.activity.idle(name)}</span>
      <div className={s.headTools}>
        <button
          type="button"
          className={s.pin}
          data-pinned={pinned}
          onClick={() => { pins.save((p) => (pinned ? p.filter((id) => id !== botId) : [...p, botId]), botId); }}
        >
          {pinned ? t.unpin : t.pin}
        </button>
        {onClose && <CloseButton onClose={onClose} />}
      </div>
    </div>
  );
}

/** The four tabs and what the chosen one shows; the pill glides, the body slides the way you went. */
export function PanelTabs({ botId, name }: { botId: string; name: string }) {
  const [kept, keep] = usePanelTab(botId);
  // A Settings row (P02) opens How it works on one part: `?row=setup:<part>`. A part not yet
  // answered shows How it works at once; then it is the kept tab like any other.
  const search: AppSearch = useSearch({ strict: false });
  const asked = setupPartOf(search.row);
  const [seen, setSeen] = useState<typeof asked>(undefined);
  const [want, setWant] = useState(false);
  if (asked !== seen) {
    setSeen(asked);
    setWant(asked !== undefined);
  } else if (want && kept === "setup") setWant(false);
  const tab: PanelTab = want ? "setup" : kept;
  useEffect(() => {
    if (want) keep("setup");
  }, [want, keep]);
  const [dir, setDir] = useState(1);
  const setTab = (k: PanelTab) => {
    setDir(TABS.indexOf(k) >= TABS.indexOf(tab) ? 1 : -1);
    keep(k);
  };
  const reduced = useReducedMotion();
  const [focusTask, setFocusTask] = useState(0);
  const id = useId();
  const refs = useRef(new Map<PanelTab, HTMLButtonElement>());
  const onKey = (e: KeyboardEvent) => {
    const i = TABS.indexOf(tab);
    const next = e.key === "ArrowRight" ? TABS[(i + 1) % TABS.length] : e.key === "ArrowLeft" ? TABS[(i + TABS.length - 1) % TABS.length] : e.key === "Home" ? TABS[0] : e.key === "End" ? TABS[TABS.length - 1] : undefined;
    if (!next) return;
    e.preventDefault();
    setTab(next);
    refs.current.get(next)?.focus();
  };
  const goTasks = () => {
    setTab("tasks");
    setFocusTask((n) => n + 1);
  };
  const slide = reduced ? 0 : tokens.space.s5 * dir;
  return (
    <>
      <div className={s.tabsBar}>
        <div role="tablist" aria-label={t.label(name)} className={s.tabs} onKeyDown={onKey}>
          {TABS.map((k) => (
            <button
              key={k}
              ref={(el) => { if (el) refs.current.set(k, el); else refs.current.delete(k); }}
              type="button"
              role="tab"
              id={`${id}-${k}`}
              aria-selected={tab === k}
              aria-controls={`${id}-panel`}
              tabIndex={tab === k ? 0 : -1}
              className={s.tab}
              onClick={() => { setTab(k); }}
            >
              {tab === k && <m.span layoutId={`panel-tab:${id}`} className={s.tabPill} transition={reduced ? motion.fade : motion.card} />}
              <span className={s.tabText}>{t.tabs[k]}</span>
            </button>
          ))}
        </div>
      </div>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${tab}`} tabIndex={0} className={s.tabPanel}>
        {/* The leaving body and the coming one share the panel's one grid cell (not the pop-layout mode: its
            inline <style> is blocked by the CSP's style-src, S01). */}
        <AnimatePresence initial={false}>
          <m.div
            key={tab}
            className={s.body}
            initial={{ opacity: 0, x: slide }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0 }}
            transition={reduced ? motion.fade : motion.card}
          >
            {tab === "activity" && <ActivityTab botId={botId} name={name} onGiveTask={goTasks} />}
            {tab === "tasks" && <TasksTab botId={botId} name={name} focus={focusTask} />}
            {tab === "library" && <LibraryTab botId={botId} name={name} />}
            {tab === "setup" && <HowItWorksTab botId={botId} name={name} focus={asked} />}
          </m.div>
        </AnimatePresence>
      </div>
    </>
  );
}

/** The side slot on a bot's page. */
export function BotPanel({ botId }: { botId: string }) {
  const name = useBotName(botId);
  const id = useId();
  return (
    <section className={s.panel} aria-label={t.label(name)}>
      <Head botId={botId} name={name} headingId={id} />
      <PanelTabs botId={botId} name={name} />
    </section>
  );
}

/** The side slot for the routed page: a bot's panel on its page. */
export function SideSlot({ fallback }: { fallback: React.ReactNode }) {
  const { botId } = useParams({ strict: false });
  return botId ? <BotPanel key={botId} botId={botId} /> : <>{fallback}</>;
}

function Sheet({ botId, compact, onClose }: { botId: string; compact: boolean; onClose: () => void }) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  // What opened the sheet (the header face has focus after its press): it grows from there.
  const [opener] = useState(() => (document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null));
  const from = useRef<HTMLElement | null>(opener);
  const [full, setFull] = useState(false);
  const reduced = useReducedMotion();
  const drag = useDragControls();
  // A drag on the handle ends in a click on it too: that click is not a toggle.
  const dragged = useRef(false);
  const name = useBotName(botId);
  const onKeyDown = useDialog({ ref, from, onClose, initial: () => ref.current?.querySelector<HTMLElement>("[role='tab'][aria-selected='true']") ?? null });
  // A bottom sheet rises from the bottom edge; the side sheet grows from the face that opened it.
  const away = reduced ? { opacity: 0 } : compact ? { y: "100%" } : GROW;
  const here = reduced ? { opacity: 1 } : compact ? { y: 0 } : { opacity: 1, scale: 1 };
  const onDragEnd = (_: unknown, info: PanInfo) => {
    if (info.offset.y < -SNAP) setFull(true);
    else if (info.offset.y > SNAP) {
      if (full) setFull(false);
      else onClose();
    }
  };
  return (
    <>
      <m.div className={sh.scrim} onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={motion.card} />
      <m.div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        className={compact ? `${sh.sheetBottom} ${s.sheetDetent}` : `${sh.sheet} ${s.sheetSide}`}
        {...(compact ? { "data-detent": full ? "full" : "half" } : {})}
        initial={away}
        animate={here}
        exit={away}
        transition={reduced ? motion.fade : motion.card}
        onKeyDown={onKeyDown}
        {...(compact ? { drag: "y" as const, dragListener: false, dragControls: drag, dragConstraints: { top: 0, bottom: 0 }, onDragStart: () => { dragged.current = true; }, onDragEnd } : {})}
      >
        {compact && (
          <button
            type="button"
            className={s.grabber}
            aria-label={full ? t.shorter : t.taller}
            onPointerDown={(e) => {
              dragged.current = false;
              drag.start(e);
            }}
            onClick={() => {
              if (!dragged.current) setFull((f) => !f);
              dragged.current = false;
            }}
          />
        )}
        <Head botId={botId} name={name} headingId={id} onClose={onClose} />
        <PanelTabs botId={botId} name={name} />
      </m.div>
    </>
  );
}

/** Mounted once in the frame. `sheet`: the side slot is a sheet at this width. */
export function BotPanelSheet({ compact, sheet }: { compact: boolean; sheet: boolean }) {
  const { value, close } = useUrlLayer("panel");
  const { ask } = useFocusHead();
  // A Settings row's part (P02) takes the focus itself, in the column as in the sheet.
  const search: AppSearch = useSearch({ strict: false });
  const part = setupPartOf(search.row);
  const open = value !== undefined && sheet;
  // Grown into a column: the panel is there beside the chat, so the sheet closes and its focus
  // moves to the panel's heading (or to the part a Settings row asked for).
  useEffect(() => {
    if (value === undefined || sheet) return;
    if (!part) ask();
    close();
  }, [value, sheet, close, ask, part]);
  return (
    <LayerPortal>
      <AnimatePresence>{open && <Sheet key={value} botId={value} compact={compact} onClose={close} />}</AnimatePresence>
    </LayerPortal>
  );
}
