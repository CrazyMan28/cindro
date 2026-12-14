/**
 * L02 the Code stage: the bot's coding sessions (its chat's CLI jobs) as tabs, the open one's
 * head (agent, folder, laptop, what it's doing), a read-only terminal made from its steps (xterm,
 * loaded lazily; a hidden list carries the same lines for screen readers and tests), the agent's
 * permission with Allow and Deny, Stop, and a box to tell the agent something (`jobs.message`).
 */
import { useNavigate, useSearch } from "@tanstack/react-router";
import { motion as m } from "motion/react";
import { lazy, Suspense, useMemo, useState, type KeyboardEvent } from "react";
import { stageWords } from "../../copy/strings";
import { motion, reduced } from "../../design/motion";
import { useDetail } from "../../services/chat";
import { folderName, jobStateWord, oneLine, saidLines, termLines, termMark, useCodingJobs, useTellAgent, useTermSteps } from "../../services/code";
import { useJobActions } from "../../services/jobs";
import type { Job } from "../../store/ingest";
import { useReducedMotion } from "../../shell/useReducedMotion";
import * as s from "./stage.css";

const Terminal = lazy(() => import("./Terminal"));

const t = stageWords.code;
const ACTIVE: ReadonlySet<string> = new Set(["queued", "running", "needs_input"]);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const agentOf = (j: Job) => str(j.agent_label) || str(j.agent) || t.agentFallback;

export function CodeView({ botId, name }: { botId: string; name: string }) {
  const navigate = useNavigate();
  const search: { job?: string } = useSearch({ strict: false });
  const { jobs, loaded, failed, retry } = useCodingJobs(botId);
  const open = jobs.find((j) => j.id === search.job) ?? jobs[0];
  const pick = (id: string) => {
    void navigate({ to: "/team/$botId/task/$kind", params: { botId, kind: "code" }, search: { job: id }, replace: true });
  };
  if (!open) {
    return (
      <div className={s.codeEmpty}>
        {failed ? (
          <>
            <p className={s.statusError} role="alert">{t.readFailed(name)}</p>
            <button type="button" className={s.quiet} onClick={retry}>{t.retry}</button>
          </>
        ) : loaded ? (
          <>
            <p className={s.emptyTitle}>{t.none(name)}</p>
            <p className={s.drawerLede}>{t.noneHint}</p>
          </>
        ) : (
          <p className={s.status} role="status">{t.loading}</p>
        )}
      </div>
    );
  }
  return (
    <div className={s.code}>
      <div role="tablist" aria-label={t.sessions} className={s.sessions}>
        {jobs.map((j) => (
          <button
            key={j.id}
            type="button"
            role="tab"
            aria-selected={j.id === open.id}
            tabIndex={j.id === open.id ? 0 : -1}
            className={s.session}
            data-live={j.active}
            onClick={() => { pick(j.id); }}
            onKeyDown={(e) => {
              const i = jobs.indexOf(j);
              const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
              if (!step) return;
              e.preventDefault();
              const next = jobs[(i + step + jobs.length) % jobs.length];
              if (next) pick(next.id);
            }}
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
  const lines = useMemo(() => [...termLines(steps ?? [], detail === "detailed"), ...tell.pending.flatMap((p) => saidLines(p.text))], [steps, detail, tell.pending]);
  const folder = folderName(str(job.repo));
  const device = str(job.device_name);
  const offline = active && job.device_online === false;

  return (
    <m.section
      aria-label={t.session(agent, job.title)}
      className={s.codeSession}
      layoutId={`tail:${job.id}`}
      transition={reduced(motion.card, reducedMotion)}
    >
      <header className={s.codeHead}>
        <div className={s.codeWho}>
          <span className={s.codeAgent}>{agent}</span>
          {[folder, device].filter(Boolean).map((w) => <span key={w} className={s.codeMeta}>{w}</span>)}
        </div>
        <span className={s.codeState} data-state={state}>{jobStateWord(state)}</span>
        {active && (
          <button type="button" className={s.quiet} onClick={actions.stop}>{t.stop}</button>
        )}
      </header>
      {active && oneLine(str(job.status)) && <p className={s.status}>{oneLine(str(job.status))}</p>}
      {offline && <p className={s.statusWait} role="status">{t.offline}</p>}
      <div className={s.termWell}>
        {steps === undefined ? (
          <p className={s.veil}>{t.loading}</p>
        ) : (
          <Suspense fallback={null}>
            <Terminal lines={lines} />
          </Suspense>
        )}
        <ul role="log" aria-label={t.terminal(agent)} className={s.termLines}>
          {lines.map((l, i) => <li key={`${String(i)}:${l}`}>{l}</li>)}
        </ul>
      </div>
      {permission && (
        <div className={s.ask} role="group" aria-label={t.wants(agent, oneLine(str(permission.summary)))}>
          <p className={s.askWords}>{t.wants(agent, oneLine(str(permission.summary)))}</p>
          <button type="button" className={s.quiet} onClick={() => { actions.respond(false); }}>{t.deny}</button>
          <button type="button" className={s.primary} onClick={() => { actions.respond(true); }}>{t.allow}</button>
        </div>
      )}
      {active ? (
        <Tell agent={agent} waiting={permission !== undefined} send={tell.send} late={tell.late} error={tell.error} />
      ) : (
        tell.error && <p className={s.statusError} role="alert">{tell.error}</p>
      )}
    </m.section>
  );
}

function Tell({ agent, waiting, send, late, error }: { agent: string; waiting: boolean; send: (text: string) => Promise<boolean>; late: boolean; error: string | undefined }) {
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
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    submit();
  };
  return (
    <div className={s.tell}>
      {error ? (
        <p className={s.statusError} role="alert">{error}</p>
      ) : waiting ? (
        <p className={s.statusWait}>{t.answerFirst(agent)}</p>
      ) : late ? (
        <p className={s.statusWait} role="status">{t.mayNotHave(agent)}</p>
      ) : null}
      <div className={s.tellRow}>
        <textarea
          className={s.tellBox}
          aria-label={t.tell(agent)}
          placeholder={t.tell(agent)}
          rows={1}
          value={text}
          disabled={waiting}
          onChange={(e) => { setText(e.target.value); }}
          onKeyDown={onKey}
        />
        <button type="button" className={s.primary} aria-disabled={waiting || !text.trim()} onClick={submit}>{t.send}</button>
      </div>
    </div>
  );
}
