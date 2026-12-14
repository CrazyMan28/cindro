/**
 * The panel's Tasks tab (S08): give the bot a task now or for later (`task.create` with the bot as
 * owner), its tasks with plain state chips and Cancel, and what it holds off on (`ledger.list`).
 */
import { useEffect, useId, useRef, useState } from "react";
import { panel as t } from "../../copy/strings";
import { useChatSession } from "../../services/chat";
import { laterTimes, useBotTasks, useCancelTask, useHolds, useQueueTask, useShownAt, whenWords } from "../../services/panel";
import * as s from "./panel.css";

const ENDED: ReadonlySet<string> = new Set(["done", "failed", "cancelled", "canceled"]);
type Tone = "live" | "needs" | "good" | "bad" | undefined;
const TONE: Record<string, Tone> = { running: "live", held: "needs", done: "good", failed: "bad" };

function Give({ botId, name, focus }: { botId: string; name: string; focus: number }) {
  const [text, setText] = useState("");
  // The Later menu's times, worked out when it opens.
  const [menu, setMenu] = useState<ReturnType<typeof laterTimes> | undefined>(undefined);
  const queue = useQueueTask(botId);
  const input = useRef<HTMLInputElement>(null);
  const menuId = useId();
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focus > 0) input.current?.focus();
  }, [focus]);
  const menuOpen = menu !== undefined;
  useEffect(() => {
    if (menuOpen) first.current?.focus();
  }, [menuOpen]);
  const go = (at?: number) => {
    queue(text, at);
    setText("");
    setMenu(undefined);
  };
  const empty = text.trim() === "";
  return (
    <form
      className={s.group}
      onSubmit={(e) => {
        e.preventDefault();
        if (!empty) go();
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
          type="button"
          className={s.small}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-controls={menuId}
          disabled={empty}
          onClick={() => { setMenu((o) => (o ? undefined : laterTimes(Date.now()))); }}
        >
          {t.tasks.later}
        </button>
        <button type="submit" className={s.primary} disabled={empty}>{t.tasks.now}</button>
        {menu && (
          <div
            id={menuId}
            role="menu"
            className={s.menu}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                setMenu(undefined);
              }
            }}
          >
            <button ref={first} type="button" role="menuitem" className={s.menuItem} onClick={() => { go(menu.hour); }}>{t.tasks.when.hour}</button>
            {menu.evening !== undefined && (
              <button type="button" role="menuitem" className={s.menuItem} onClick={() => { go(menu.evening); }}>{t.tasks.when.evening}</button>
            )}
            <button type="button" role="menuitem" className={s.menuItem} onClick={() => { go(menu.morning); }}>{t.tasks.when.morning}</button>
          </div>
        )}
      </div>
    </form>
  );
}

function List({ botId, name, onWrite }: { botId: string; name: string; onWrite: () => void }) {
  const sid = useChatSession(botId, undefined);
  const { rows, loaded } = useBotTasks(botId, sid, true);
  const cancel = useCancelTask();
  const now = useShownAt();
  if (!loaded) return null;
  if (rows.length === 0) {
    return (
      <div className={s.empty}>
        <p className={s.emptyTitle}>{t.tasks.empty(name)}</p>
        <p className={s.quiet}>{t.tasks.emptyBody}</p>
        <button type="button" className={s.small} onClick={onWrite}>{t.tasks.emptyAction}</button>
      </div>
    );
  }
  return (
    <ul className={s.list} aria-label={t.tasks.list(name)}>
      {rows.map((w) => {
        const at = typeof w.spec.not_before === "number" ? w.spec.not_before : 0;
        const later = w.status === "pending" && at > now;
        return (
          <li key={w.id} className={s.row}>
            <span className={s.rowMain}>{w.title || w.prompt}</span>
            <span className={s.chip} data-tone={later ? undefined : TONE[w.status]}>
              {later ? t.tasks.starts(whenWords(at, now)) : (t.tasks.state[w.status] ?? w.status)}
            </span>
            {!ENDED.has(w.status) && (
              <button type="button" className={s.small} aria-label={t.tasks.cancel(w.title || w.prompt)} onClick={() => { cancel(w.id); }}>
                {t.library.cancel}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Holds({ botId }: { botId: string }) {
  const holds = useHolds(botId);
  const now = useShownAt();
  if (holds.length === 0) return null;
  return (
    <section className={s.group} aria-labelledby={`${botId}-holds`}>
      <h3 id={`${botId}-holds`} className={s.groupTitle}>{t.tasks.holds}</h3>
      <ul className={s.list} aria-label={t.tasks.holds}>
        {holds.map((h) => (
          <li key={String(h.id)} className={s.row}>
            <span className={s.rowMain}>
              {h.reason}
              {h.until > 0 && <span className={s.rowSub}>{t.tasks.holdUntil(whenWords(h.until, now))}</span>}
            </span>
          </li>
        ))}
      </ul>
    </section>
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
