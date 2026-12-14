/**
 * L02 the Code stage: the bot's coding sessions (its chat's CLI jobs) as tabs, the open one's
 * head (agent, folder, laptop, what it's doing), a read-only terminal made from its steps (xterm,
 * loaded lazily; until it loads, or if it can't, the same lines show in a plain list), the
 * agent's permission with Allow and Deny, Stop, and a box to tell the agent something
 * (`jobs.message`).
 */
import { useNavigate, useSearch } from "@tanstack/react-router";
import { motion as m } from "motion/react";
import { Component, lazy, Suspense, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { stageWords } from "../../copy/strings";
import { motion, reduced } from "../../design/motion";
import { useDetail } from "../../services/chat";
import { setDraft } from "../../services/composer";
import { folderName, jobStateWord, oneLine, pendingRows, termMark, termRows, useAnswer, useCodingJobs, useTellAgent, useTermSteps } from "../../services/code";
import { useJobActions } from "../../services/jobs";
import type { Job } from "../../store/ingest";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { EmptyState } from "../../ui/EmptyState";
import { ReceiptPill } from "../../ui/ReceiptPill";
import { isImeEnter } from "../chat/slash";
import * as s from "./stage.css";
import { TermList } from "./TermList";

const Terminal = lazy(() => import("./Terminal"));

const t = stageWords.code;
const ACTIVE: ReadonlySet<string> = new Set(["queued", "running", "needs_input"]);
/** Core takes at most this much in one message (`jobs.message`). */
const MESSAGE_MAX = 8000;
/** The box says how much is left once you're this close. */
const MESSAGE_WARN = 500;
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const agentOf = (j: Job) => str(j.agent_label) || str(j.agent) || t.agentFallback;
const tabId = (id: string) => `code-task-${id}`;

/** If xterm can't load (a stale chunk after an update), the lines show in the plain list instead. */
class TermBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export function CodeView({ botId, name }: { botId: string; name: string }) {
  const navigate = useNavigate();
  const search: { job?: string } = useSearch({ strict: false });
  const { jobs, loaded, failed, retry } = useCodingJobs(botId);
  const open = jobs.find((j) => j.id === search.job) ?? jobs[0];
  const pick = (id: string) => {
    void navigate({ to: "/team/$botId/task/$kind", params: { botId, kind: "code" }, search: { job: id }, replace: true });
  };
  if (!open) {
    const ask = () => {
      setDraft(`bot:${botId}`, t.askToCodePrefill);
      void navigate({ to: "/team/$botId", params: { botId } });
    };
    return (
      <div className={s.codeEmpty}>
        {failed ? (
          <>
            <p className={s.statusError} role="alert">{t.readFailed(name)}</p>
            <button type="button" className={s.quiet} onClick={retry}>{t.retry}</button>
          </>
        ) : loaded ? (
          <EmptyState title={t.none(name)} body={t.noneHint} action={{ label: t.askToCode(name), onClick: ask }} />
        ) : (
          <p className={s.status} role="status">{t.loading}</p>
        )}
      </div>
    );
  }
  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const to = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? jobs.length - 1 : undefined;
    if (to === undefined) return;
    e.preventDefault();
    const next = jobs[(to + jobs.length) % jobs.length];
    if (!next) return;
    pick(next.id);
    document.getElementById(tabId(next.id))?.focus();
  };
  return (
    <div className={s.code}>
      <div role="tablist" aria-label={t.sessions} className={s.sessions}>
        {jobs.map((j, i) => (
          <button
            key={j.id}
            id={tabId(j.id)}
            type="button"
            role="tab"
            aria-selected={j.id === open.id}
            tabIndex={j.id === open.id ? 0 : -1}
            className={s.session}
            data-live={j.active}
            title={t.session(agentOf(j), j.title)}
            onClick={() => { pick(j.id); }}
            onKeyDown={(e) => { onTabKey(e, i); }}
          >
            {t.session(agentOf(j), j.title)}
          </button>
        ))}
      </div>
      <Session key={open.id} job={open} />
    </div>
  );
}

function Session({ job }: { job: Job }) {
  const reducedMotion = useReducedMotion();
  const agent = agentOf(job);
  const state = str(job.state);
  const active = ACTIVE.has(state);
  const { steps } = useTermSteps(job.id, termMark(job));
  const [detail] = useDetail("stage");
  const tell = useTellAgent(job.id, agent, steps);
  const actions = useJobActions(job.id);
  const permission = state === "needs_input" && typeof job.permission === "object" && job.permission !== null ? (job.permission as Record<string, unknown>) : undefined;
  const rows = useMemo(() => [...termRows(steps ?? [], detail === "detailed"), ...pendingRows(tell.pending)], [steps, detail, tell.pending]);
  const folder = folderName(str(job.repo));
  const device = str(job.device_name);
  const offline = active && job.device_online === false;
  const status = oneLine(str(job.status));
  const error = state === "failed" ? oneLine(str(job.error)) : "";
  const label = t.terminal(agent);
  const plain = <TermList rows={rows} label={label} shown />;

  return (
    <section aria-label={t.session(agent, job.title)} className={s.codeSession}>
      <header className={s.codeHead}>
        <div className={s.codeWho}>
          <span className={s.codeAgent}>{agent}</span>
          {folder && <span className={s.codeFolder}>{folder}</span>}
          {device && <span className={s.codeMeta}>{device}</span>}
        </div>
        <span className={s.codeState} data-state={state}>{jobStateWord(state)}</span>
        {active && (
          <button type="button" className={s.quiet} onClick={actions.stop}>{t.stop}</button>
        )}
      </header>
      {active && !permission && status && <p className={s.status}>{status}</p>}
      {error && <p className={s.statusError}>{error}</p>}
      {offline && <p className={s.statusWait} role="status">{t.offline}</p>}
      <m.div className={s.termWell} layoutId={`tail:${job.id}`} transition={reduced(motion.big, reducedMotion)}>
        {steps === undefined ? (
          <div className={s.veil}><p className={s.veilWords}>{t.loading}</p></div>
        ) : (
          <TermBoundary fallback={plain}>
            <Suspense fallback={plain}>
              <Terminal rows={rows} label={label} />
            </Suspense>
          </TermBoundary>
        )}
        {steps !== undefined && rows.length === 0 && <div className={s.veil}><p className={s.veilWords}>{t.noOutput}</p></div>}
      </m.div>
      {permission && <Ask key={str(permission.summary)} id={job.id} agent={agent} summary={oneLine(str(permission.summary))} />}
      {active ? (
        <Tell agent={agent} waiting={permission !== undefined} send={tell.send} resend={tell.resend} late={tell.late} error={tell.error} />
      ) : (
        tell.error && <p className={s.statusError} role="alert">{tell.error}</p>
      )}
    </section>
  );
}

function Ask({ id, agent, summary }: { id: string; agent: string; summary: string }) {
  const { sent, answer } = useAnswer(id);
  return (
    <div className={s.ask} role="group" aria-label={t.wants(agent, summary)}>
      <p className={s.askWords}>{t.wants(agent, summary)}</p>
      {sent === undefined ? (
        <>
          <button type="button" className={s.deny} onClick={() => { void answer(false); }}>{t.deny}</button>
          <button type="button" className={s.primary} onClick={() => { void answer(true); }}>{t.allow}</button>
        </>
      ) : (
        <ReceiptPill tone={sent ? "done" : "stopped"} parts={[t.sent, sent ? t.allow : t.deny]} />
      )}
    </div>
  );
}

function Tell({ agent, waiting, send, resend, late, error }: { agent: string; waiting: boolean; send: (text: string) => Promise<boolean>; resend: () => Promise<void>; late: boolean; error: string | undefined }) {
  const [text, setText] = useState("");
  const submit = () => {
    const body = text;
    if (!body.trim() || waiting) return;
    setText("");
    void send(body).then((ok) => {
      if (!ok) setText((now) => now || body);
    });
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== "Enter" || e.shiftKey || isImeEnter(e.nativeEvent)) return;
    e.preventDefault();
    submit();
  };
  const left = MESSAGE_MAX - text.length;
  return (
    <div className={s.tell}>
      {error ? (
        <p className={s.statusError} role="alert">{error}</p>
      ) : waiting ? (
        <p className={s.statusNeeds}>{t.answerFirst(agent)}</p>
      ) : late ? (
        <p className={s.statusWait} role="status">
          {t.mayNotHave(agent)}{" "}
          <button type="button" className={s.inlineLink} onClick={() => { void resend(); }}>{t.sendAgain}</button>
        </p>
      ) : null}
      <div className={s.tellRow}>
        <textarea
          className={s.tellBox}
          aria-label={t.tell(agent)}
          placeholder={t.tell(agent)}
          rows={1}
          maxLength={MESSAGE_MAX}
          value={text}
          disabled={waiting}
          onChange={(e) => { setText(e.target.value); }}
          onKeyDown={onKey}
        />
        <button type="button" className={s.primary} aria-disabled={waiting || !text.trim()} onClick={submit}>{t.send}</button>
      </div>
      {left <= MESSAGE_WARN && <p className={s.status} role="status">{t.left(left)}</p>}
    </div>
  );
}
