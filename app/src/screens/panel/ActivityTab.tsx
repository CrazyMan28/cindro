/**
 * The panel's Activity tab (S08): what the bot suggests, its computer, what it is doing now (its
 * line, its work, the brain it thinks with, coding on your laptop), and what it did (the action
 * history, each state in plain words, Cancel where Core allows).
 */
import { panel as t } from "../../copy/strings";
import { useActivityLine } from "../../services/bots";
import { useChatSession, useSendText, useSession } from "../../services/chat";
import { useActions, useCancelAction, useChatJobs, usePanel, usePanelRead, useSuggestions } from "../../services/panel";
import { useUrlLayer } from "../../shell/urlLayer";
import { Group, Loadable, PanelEmpty, PanelList, PanelRow } from "./parts";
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
const WORK_TONE: Record<string, Tone> = { running: "live", needs_input: "needs" };

function Suggestions({ botId, sid }: { botId: string; sid: string | undefined }) {
  const panel = usePanel(botId).data;
  const { shown, hide } = useSuggestions(botId, panel?.suggestions ?? []);
  const send = useSendText(panel?.standing_session_id || sid);
  const approval = useUrlLayer("approval");
  if (shown.length === 0) return null;
  return (
    <Group id={`${botId}-suggestions`} title={t.activity.suggestions}>
      <PanelList label={t.activity.suggestions} cards>
        {shown.map((g, i) => (
          <PanelRow key={g.id} i={i} className={s.card}>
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
            <button type="button" className={s.iconOnly} aria-label={t.activity.hide(g.text)} onClick={() => { hide(g); }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          </PanelRow>
        ))}
      </PanelList>
    </Group>
  );
}

const COMPUTER_TONE = { asleep: undefined, awake: "good", working: "live" } as const;

/** The computer, one line until L01's stream: its state as a chip, and what that means. */
function Computer({ botId, name, sid }: { botId: string; name: string; sid: string | undefined }) {
  const computer = usePanel(botId).data?.computer;
  const watched = useSession(computer?.session_id ?? sid);
  // Nothing is said about the computer until Core has (DESIGN rule 1).
  if (!computer) return null;
  const state = computer.state === "none" ? "asleep" : watched?.working === true ? "working" : "awake";
  return (
    <figure className={s.computer} aria-label={t.activity.computer(name)} data-state={state}>
      <svg className={s.glyph} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="4" width="18" height="12" rx="2" />
        <path d="M8 20h8M12 16v4" />
      </svg>
      <span className={s.rowMain}>
        <span className={s.computerName}>{t.activity.computerName}</span>
        <figcaption className={s.rowSub}>{t.activity.computerHint[state]}</figcaption>
      </span>
      <span className={s.chip} data-tone={COMPUTER_TONE[state]}>{t.activity.computerState[state]}</span>
    </figure>
  );
}

/** Now: the bot's line, its work in this chat, the brain it thinks with, and coding on your laptop. */
function Now({ botId, name, sid }: { botId: string; name: string; sid: string | undefined }) {
  const brain = usePanel(botId).data?.voice_brain;
  const { line } = useActivityLine(botId);
  const work = useChatJobs(sid).filter((j) => j.active);
  const coding = work.filter((j) => typeof j.device_name === "string" && j.device_name !== "");
  const codingRunning = coding.filter((j) => j.state === "running").length;
  if (!brain?.model && work.length === 0 && !line) return null;
  return (
    <Group id={`${botId}-now`} title={t.activity.now}>
      {line && <div className={s.nowLine}>{line}</div>}
      {work.length > 0 && (
        <PanelList label={t.activity.work(name)}>
          {work.map((j, i) => (
            <PanelRow key={j.id} i={i} className={s.rowStack}>
              <span className={s.rowLabel}>
                <span>{j.title}</span>
                {j.status && <span className={s.rowSub}>{j.status}</span>}
              </span>
              <span className={s.chip} data-tone={WORK_TONE[j.state]}>{t.activity.workState[j.state] ?? t.activity.workStateOther}</span>
            </PanelRow>
          ))}
        </PanelList>
      )}
      {brain?.model && <p className={s.quiet}>{t.activity.brain(brain.model)}</p>}
      {coding.length > 0 && (
        <p className={s.inline}>
          <span className={s.rowMain}>{t.activity.coding}</span>
          <span className={s.chip} data-tone="live">{t.activity.codingCount(codingRunning, coding.length)}</span>
        </p>
      )}
    </Group>
  );
}

function History({ botId, name, sid, onGiveTask }: { botId: string; name: string; sid: string | undefined; onGiveTask: () => void }) {
  const actions = useActions(sid);
  const { cancel, busy } = useCancelAction();
  const title = t.activity.history(name);
  return (
    <Group id={`${botId}-history`} title={title}>
      <Loadable read={actions} what={title}>
        {actions.loaded && actions.rows.length === 0 ? (
          <PanelEmpty title={t.activity.historyEmpty(name)} action={{ label: t.activity.historyAction, onClick: onGiveTask }} />
        ) : (
          <PanelList label={title}>
            {actions.rows.map((a, i) => {
              const label = a.label ?? a.target_label ?? a.operation ?? a.tool;
              return (
                <PanelRow key={a.action_id} i={i} className={s.rowStack}>
                  <span className={s.rowLabel}>{label}</span>
                  <span className={s.chip} data-tone={TONE[a.status]}>{t.activity.status[a.status] ?? t.activity.statusOther}</span>
                  {a.can_cancel && (
                    <button type="button" className={s.rowAction} aria-label={t.activity.cancel(label)} disabled={busy.has(a.action_id)} onClick={() => { cancel(a.action_id); }}>
                      {t.library.cancel}
                    </button>
                  )}
                </PanelRow>
              );
            })}
          </PanelList>
        )}
      </Loadable>
    </Group>
  );
}

export function ActivityTab({ botId, name, onGiveTask }: { botId: string; name: string; onGiveTask: () => void }) {
  const sid = useChatSession(botId, undefined).sid;
  const read = usePanelRead(botId);
  return (
    <>
      {read.failed && <Loadable read={read} what={t.label(name)}>{null}</Loadable>}
      <Suggestions botId={botId} sid={sid} />
      <Computer botId={botId} name={name} sid={sid} />
      <Now botId={botId} name={name} sid={sid} />
      <History botId={botId} name={name} sid={sid} onGiveTask={onGiveTask} />
    </>
  );
}
