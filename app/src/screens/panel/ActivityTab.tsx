/**
 * The panel's Activity tab (S08): what the bot suggests, its computer, what it runs on now, and
 * what it did (the action history, each state in plain words, Cancel where Core allows).
 */
import { panel as t } from "../../copy/strings";
import { useChatSession, useSendText, useSession } from "../../services/chat";
import { useActions, useCancelAction, useChatJobs, useHideSuggestion, usePanel } from "../../services/panel";
import { useUrlLayer } from "../../shell/urlLayer";
import * as s from "./panel.css";

type Tone = "live" | "needs" | "good" | "bad" | undefined;
const TONE: Record<string, Tone> = {
  executing: "live",
  checking: "live",
  authorized: "live",
  awaiting_approval: "needs",
  completed: "good",
  denied: "bad",
  failed: "bad",
  uncertain: "needs",
};

function Suggestions({ botId, sid }: { botId: string; sid: string | undefined }) {
  const panel = usePanel(botId).data;
  const { hidden, hide } = useHideSuggestion(botId);
  const send = useSendText(panel?.standing_session_id || sid);
  const approval = useUrlLayer("approval");
  const list = (panel?.suggestions ?? []).filter((g) => !hidden.has(g.id));
  if (list.length === 0) return null;
  return (
    <section className={s.group} aria-labelledby={`${botId}-suggestions`}>
      <h3 id={`${botId}-suggestions`} className={s.groupTitle}>{t.activity.suggestions}</h3>
      <ul className={s.list} aria-label={t.activity.suggestions}>
        {list.map((g) => (
          <li key={g.id} className={s.row}>
            <button
              type="button"
              className={s.rowButton}
              onClick={() => {
                if (g.kind === "approval") approval.open(g.id);
                else send(g.text);
              }}
            >
              {g.text}
            </button>
            <button type="button" className={s.iconOnly} aria-label={t.activity.hide(g.text)} onClick={() => { hide(g.id); }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Computer({ botId, name, sid }: { botId: string; name: string; sid: string | undefined }) {
  const computer = usePanel(botId).data?.computer;
  const watched = useSession(computer?.session_id ?? sid);
  const state = !computer || computer.state === "none" ? "asleep" : watched?.working === true ? "working" : "awake";
  return (
    <figure className={s.computer} aria-label={t.activity.computer(name)} data-state={state}>
      <p className={s.computerState}>{t.activity.computerState[state]}</p>
      <figcaption>{t.activity.computerHint[state]}</figcaption>
    </figure>
  );
}

function RunsOn({ botId, sid }: { botId: string; sid: string | undefined }) {
  const brain = usePanel(botId).data?.voice_brain;
  const jobs = useChatJobs(sid).filter((j) => j.active);
  const running = jobs.filter((j) => j.state === "running").length;
  const coding = jobs.some((j) => typeof j.device_name === "string" && j.device_name !== "");
  if (!brain?.model && jobs.length === 0) return null;
  return (
    <section className={s.group} aria-labelledby={`${botId}-now`}>
      <h3 id={`${botId}-now`} className={s.groupTitle}>{t.activity.now}</h3>
      {brain?.model && <p className={s.quiet}>{t.activity.brain(brain.model)}</p>}
      {coding && (
        <p className={s.row}>
          <span className={s.rowMain}>{t.activity.coding}</span>
          <span className={s.chip} data-tone="live">{t.activity.codingCount(running, jobs.length)}</span>
        </p>
      )}
    </section>
  );
}

function History({ botId, name, sid, onGiveTask }: { botId: string; name: string; sid: string | undefined; onGiveTask: () => void }) {
  const { rows, loaded } = useActions(sid);
  const cancel = useCancelAction();
  const title = t.activity.history(name);
  return (
    <section className={s.group} aria-labelledby={`${botId}-history`}>
      <h3 id={`${botId}-history`} className={s.groupTitle}>{title}</h3>
      {loaded && rows.length === 0 ? (
        <div className={s.empty}>
          <p className={s.emptyTitle}>{t.activity.historyEmpty(name)}</p>
          <button type="button" className={s.small} onClick={onGiveTask}>{t.activity.historyAction}</button>
        </div>
      ) : (
        <ul className={s.list} aria-label={title}>
          {rows.map((a) => {
            const label = a.label ?? a.target_label ?? a.operation ?? a.tool;
            return (
              <li key={a.action_id} className={s.row}>
                <span className={s.rowMain}>{label}</span>
                <span className={s.chip} data-tone={TONE[a.status]}>{t.activity.status[a.status] ?? a.status}</span>
                {a.can_cancel && (
                  <button type="button" className={s.small} aria-label={t.activity.cancel(label)} onClick={() => { cancel(a.action_id); }}>
                    {t.library.cancel}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function ActivityTab({ botId, name, onGiveTask }: { botId: string; name: string; onGiveTask: () => void }) {
  const sid = useChatSession(botId, undefined);
  return (
    <>
      <Suggestions botId={botId} sid={sid} />
      <Computer botId={botId} name={name} sid={sid} />
      <RunsOn botId={botId} sid={sid} />
      <History botId={botId} name={name} sid={sid} onGiveTask={onGiveTask} />
    </>
  );
}
