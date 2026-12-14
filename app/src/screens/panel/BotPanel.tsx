/**
 * A bot's panel (S08, DESIGN §6.6): its head (face, name, role, line, Pin) over four tabs,
 * Activity, Tasks, Library and How it works (P02). On a bot's page it is the side slot; on medium and compact the
 * header face opens it as a sheet (`?panel=`), half height first on compact, then 92%.
 */
import { useParams, useSearch } from "@tanstack/react-router";
import { AnimatePresence, motion as m } from "motion/react";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { panel as t, shell } from "../../copy/strings";
import { growFrom as GROW, motion } from "../../design/motion";
import { tokens } from "../../design/tokens";
import { Face, type FaceHandle } from "../../face/Face";
import { clientFaceState } from "../../face/faceState";
import { useActivityLine, useBotName, useBotRows, usePinSaver, usePins } from "../../services/bots";
import { useChatSession, useSession } from "../../services/chat";
import { usePanel } from "../../services/panel";
import { type AppSearch, setupPartOf } from "../../routes/search";
import { useConnection, useToasts } from "../../services/services";
import { useDialog } from "../../shell/dialog";
import { LayerPortal } from "../../shell/LayerPortal";
import * as sh from "../../shell/shell.css";
import { useUrlLayer } from "../../shell/urlLayer";
import { ActivityTab } from "./ActivityTab";
import { HowItWorksTab } from "./howitworks/HowItWorksTab";
import { LibraryTab } from "./LibraryTab";
import * as s from "./panel.css";
import { TasksTab } from "./TasksTab";

const TABS = ["activity", "tasks", "library", "setup"] as const;
type Tab = (typeof TABS)[number];

function Head({ botId, name }: { botId: string; name: string }) {
  const row = useBotRows()?.find((r) => r.id === botId);
  const panel = usePanel(botId).data;
  const identity = (panel?.bot.identity ?? {}) as Record<string, unknown>;
  const role = typeof identity.personality === "string" ? identity.personality : "";
  const sid = useChatSession(botId, undefined);
  const working = useSession(sid)?.working === true;
  const { line } = useActivityLine(botId);
  const { state } = useConnection();
  const pins = usePins();
  const saver = usePinSaver();
  const { show } = useToasts();
  const pinned = pins.includes(botId);
  const face = useRef<FaceHandle>(null);
  useEffect(() => {
    if (saver.failed) show(t.pinFailed);
  }, [saver.failed, show]);
  const faceState = clientFaceState(working ? "working" : (row?.faceState ?? "idle"), { offline: state !== "connected" });
  return (
    <div className={s.head}>
      <button type="button" className={s.faceButton} onClick={() => { face.current?.play("hop"); }}>
        <Face name={name} {...(row?.body ? { body: row.body } : {})} color={row?.color ?? tokens.color.mut} state={faceState} activity={line} size={tokens.size.facePanel} botId={botId} handle={face} />
      </button>
      <h2 className={s.name}>{name}</h2>
      {role && <p className={s.role}>{role}</p>}
      <span className={s.line}>{line || t.activity.idle(name)}</span>
      <button
        type="button"
        className={s.pin}
        aria-pressed={pinned}
        onClick={() => { saver.save(pinned ? pins.filter((p) => p !== botId) : [...pins, botId]); }}
      >
        {t.pin}
      </button>
    </div>
  );
}

/** The four tabs and what the chosen one shows. */
export function PanelTabs({ botId, name, kept }: { botId: string; name: string; kept?: Map<string, Tab> }) {
  // A Settings row (P02) opens How it works on one part: `?row=setup:<part>`.
  const search: AppSearch = useSearch({ strict: false });
  const asked = setupPartOf(search.row);
  const [tab, choose] = useState<Tab>(() => (asked ? "setup" : (kept?.get(botId) ?? "activity")));
  const [seen, setSeen] = useState(asked);
  if (asked !== seen) {
    setSeen(asked);
    if (asked) choose("setup");
  }
  const setTab = (k: Tab) => {
    kept?.set(botId, k);
    choose(k);
  };
  const [focusTask, setFocusTask] = useState(0);
  const id = useId();
  const refs = useRef(new Map<Tab, HTMLButtonElement>());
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
  return (
    <>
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
            {t.tabs[k]}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${tab}`} className={s.body}>
        {tab === "activity" && <ActivityTab botId={botId} name={name} onGiveTask={goTasks} />}
        {tab === "tasks" && <TasksTab botId={botId} name={name} focus={focusTask} />}
        {tab === "library" && <LibraryTab botId={botId} name={name} />}
        {tab === "setup" && <HowItWorksTab botId={botId} name={name} focus={asked} />}
      </div>
    </>
  );
}

/** The side slot on a bot's page. */
export function BotPanel({ botId, kept }: { botId: string; kept?: Map<string, Tab> }) {
  const name = useBotName(botId);
  return (
    <section className={s.panel} aria-label={t.label(name)}>
      <Head botId={botId} name={name} />
      <PanelTabs botId={botId} name={name} {...(kept ? { kept } : {})} />
    </section>
  );
}

/** The side slot for the routed page: a bot's panel on its page. */
export function SideSlot({ fallback }: { fallback: React.ReactNode }) {
  const { botId } = useParams({ strict: false });
  // The tab is kept per bot while this window runs (DESIGN §6.6).
  const [kept] = useState(() => new Map<string, Tab>());
  return botId ? <BotPanel key={botId} botId={botId} kept={kept} /> : <>{fallback}</>;
}

function Sheet({ botId, compact, onClose }: { botId: string; compact: boolean; onClose: () => void }) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const from = useRef<HTMLElement>(null);
  const [full, setFull] = useState(false);
  const name = useBotName(botId);
  const onKeyDown = useDialog({ ref, from, onClose, initial: () => ref.current?.querySelector<HTMLElement>("[role='tab'][aria-selected='true']") ?? null });
  return (
    <>
      <m.div className={sh.scrim} onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={motion.card} />
      <m.div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        className={compact ? `${sh.sheetBottom} ${s.sheetDetent}` : sh.sheet}
        {...(compact ? { "data-detent": full ? "full" : "half" } : {})}
        initial={GROW}
        animate={{ opacity: 1, scale: 1 }}
        exit={GROW}
        transition={motion.card}
        onKeyDown={onKeyDown}
      >
        {compact && (
          <button type="button" className={s.grabber} aria-label={full ? t.shorter : t.taller} onClick={() => { setFull((f) => !f); }} />
        )}
        <div className={sh.sheetHead}>
          <h2 id={id} className={sh.sheetTitle}>{name}</h2>
          <button type="button" className={sh.iconButton} aria-label={shell.close} onClick={onClose}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>
        <PanelTabs botId={botId} name={name} />
      </m.div>
    </>
  );
}

/** Mounted once in the frame. `sheet`: the side slot is a sheet at this width. */
export function BotPanelSheet({ compact, sheet }: { compact: boolean; sheet: boolean }) {
  const { value, close } = useUrlLayer("panel");
  const open = value !== undefined && sheet;
  // Grown into a column: the panel is there beside the chat, so the sheet closes.
  useEffect(() => {
    if (value !== undefined && !sheet) close();
  }, [value, sheet, close]);
  return (
    <LayerPortal>
      <AnimatePresence>{open && <Sheet key={value} botId={value} compact={compact} onClose={close} />}</AnimatePresence>
    </LayerPortal>
  );
}
