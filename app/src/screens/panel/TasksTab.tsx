/**
 * The panel's Tasks tab (S08): give the bot a task now or for later (`task.create` with the bot as
 * owner), its tasks with plain state chips and Cancel, and what it holds off on (`ledger.list`).
 */
import { AnimatePresence, motion as m } from "motion/react";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { panel as t } from "../../copy/strings";
import { growFrom as GROW, motion } from "../../design/motion";
import { useChatSession } from "../../services/chat";
import { isPending, laterTimes, useBotTasks, useCancelTask, useHolds, useQueueTask, useShownAt, whenWords } from "../../services/panel";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { Group, Loadable, PanelEmpty, PanelList, PanelRow } from "./parts";
import * as s from "./panel.css";

/** Core's end states: no Cancel. */
const ENDED: ReadonlySet<string> = new Set(["done", "error", "failed", "cancelled", "canceled"]);
type Tone = "live" | "needs" | "good" | "bad" | undefined;
const TONE: Record<string, Tone> = { running: "live", claimed: "live", held: "needs", blocked: "needs", done: "good", error: "bad", failed: "bad" };

/** The Later menu: arrow keys move, Esc closes and gives focus back to Later. */
function LaterMenu({ id, times, onPick, onClose }: { id: string; times: ReturnType<typeof laterTimes>; onPick: (at: number) => void; onClose: (refocus: boolean) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("[role='menuitem']")?.focus();
  }, []);
  const onKeyDown = (e: KeyboardEvent) => {
    const items = [...(ref.current?.querySelectorAll<HTMLElement>("[role='menuitem']") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    const go = (n: number) => {
      e.preventDefault();
      items[(n + items.length) % items.length]?.focus();
    };
    if (e.key === "ArrowDown") go(i + 1);
    else if (e.key === "ArrowUp") go(i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(items.length - 1);
    else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose(true);
    } else if (e.key === "Tab") onClose(false);
  };
  return (
    <m.div
      ref={ref}
      id={id}
      role="menu"
      className={s.menu}
      onKeyDown={onKeyDown}
      initial={reduced ? { opacity: 0 } : GROW}
      animate={{ opacity: 1, scale: 1 }}
      exit={reduced ? { opacity: 0 } : GROW}
      transition={reduced ? motion.fade : motion.card}
    >
      <button type="button" role="menuitem" tabIndex={-1} className={s.menuItem} onClick={() => { onPick(times.hour); }}>{t.tasks.when.hour}</button>
      {times.evening !== undefined && (
        <button type="button" role="menuitem" tabIndex={-1} className={s.menuItem} onClick={() => { if (times.evening !== undefined) onPick(times.evening); }}>{t.tasks.when.evening}</button>
      )}
      <button type="button" role="menuitem" tabIndex={-1} className={s.menuItem} onClick={() => { onPick(times.morning); }}>{t.tasks.when.morning}</button>
    </m.div>
  );
}

function Give({ botId, name, focus }: { botId: string; name: string; focus: number }) {
  const [text, setText] = useState("");
  // The Later menu's times, worked out when it opens.
  const [menu, setMenu] = useState<ReturnType<typeof laterTimes> | undefined>(undefined);
  const queue = useQueueTask(botId, name);
  const input = useRef<HTMLInputElement>(null);
  const later = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  useEffect(() => {
    if (focus > 0) input.current?.focus();
  }, [focus]);
  const go = (at?: number) => {
    queue(text, at);
    setText("");
    setMenu(undefined);
  };
  const close = (refocus: boolean) => {
    setMenu(undefined);
    if (refocus) later.current?.focus();
  };
  const empty = text.trim() === "";
  return (
    <form
      className={s.group}
      onSubmit={(e) => {
        e.preventDefault();
        if (!empty) go();
      }}
      onBlur={(e) => {
        // Focus left the form (or the window): the menu closes.
        if (menu && !e.currentTarget.contains(e.relatedTarget)) setMenu(undefined);
      }}
    >
      <input
        ref={input}
        className={s.field}
        aria-label={t.tasks.give(name)}
        placeholder={t.tasks.placeholder}
        value={text}
        onChange={(e) => { setText(e.target.value); }}
      />
      <div className={s.formRow}>
        <button
          ref={later}
          type="button"
          className={s.small}
          aria-haspopup="menu"
          aria-expanded={menu !== undefined}
          aria-controls={menuId}
          disabled={empty}
          onClick={() => { setMenu((o) => (o ? undefined : laterTimes(Date.now()))); }}
        >
          {t.tasks.later}
        </button>
        <button type="submit" className={s.primary} disabled={empty}>{t.tasks.now}</button>
        <AnimatePresence>
          {menu && <LaterMenu id={menuId} times={menu} onPick={go} onClose={close} />}
        </AnimatePresence>
      </div>
    </form>
  );
}

function List({ botId, name, onWrite }: { botId: string; name: string; onWrite: () => void }) {
  const sid = useChatSession(botId, undefined).sid;
  const tasks = useBotTasks(botId, sid, true);
  const { cancel, busy } = useCancelTask();
  const now = useShownAt();
  return (
    <Loadable read={tasks} what={t.tasks.tasksWhat}>
      {!tasks.loaded ? null : tasks.rows.length === 0 ? (
        <PanelEmpty title={t.tasks.empty(name)} body={t.tasks.emptyBody} action={{ label: t.tasks.emptyAction, onClick: onWrite }} />
      ) : (
        <PanelList label={t.tasks.list(name)}>
          {tasks.rows.map((w, i) => {
            const at = typeof w.spec.not_before === "number" ? w.spec.not_before : 0;
            const later = w.status === "pending" && at > now;
            const title = w.title || w.prompt;
            return (
              <PanelRow key={w.id} i={i} className={s.rowStack}>
                <span className={s.rowLabel}>{title}</span>
                <span className={s.chip} data-tone={later ? undefined : TONE[w.status]}>
                  {later ? t.tasks.starts(whenWords(at, now)) : (t.tasks.state[w.status] ?? t.tasks.stateOther)}
                </span>
                {!ENDED.has(w.status) && (
                  <button
                    type="button"
                    className={s.rowAction}
                    aria-label={t.tasks.cancel(title)}
                    disabled={isPending(w.id) || busy.has(w.id)}
                    onClick={() => { cancel(w.id); }}
                  >
                    {t.library.cancel}
                  </button>
                )}
              </PanelRow>
            );
          })}
        </PanelList>
      )}
    </Loadable>
  );
}

function Holds({ botId }: { botId: string }) {
  const holds = useHolds(botId, true);
  const now = useShownAt();
  if (holds.length === 0) return null;
  return (
    <Group id={`${botId}-holds`} title={t.tasks.holds}>
      <PanelList label={t.tasks.holds}>
        {holds.map((h, i) => (
          <PanelRow key={String(h.id)} i={i}>
            <span className={s.rowMain}>
              <span>{h.reason}</span>
              {h.until > 0 && <span className={s.rowSub}>{t.tasks.holdUntil(whenWords(h.until, now))}</span>}
            </span>
          </PanelRow>
        ))}
      </PanelList>
    </Group>
  );
}

export function TasksTab({ botId, name, focus }: { botId: string; name: string; focus: number }) {
  // Each bump focuses the task box: from Activity's "Give it a task", or the empty list's action.
  const [nudge, setNudge] = useState(0);
  return (
    <>
      <Give botId={botId} name={name} focus={focus + nudge} />
      <List botId={botId} name={name} onWrite={() => { setNudge((n) => n + 1); }} />
      <Holds botId={botId} />
    </>
  );
}
