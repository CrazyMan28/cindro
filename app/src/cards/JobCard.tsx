/**
 * A task a bot started (S07, FEATURES A.jobs-workers, P.job-cards-stop, P.coding-workers). It is
 * one element from the bot's `start_job` call to the job's end: a ghost ("Starting") that fills in
 * place when Core's job is known (the same `layoutId`), or says it didn't start. Live, it shows the
 * job's state, its status with a timer, and Stop (this job only, `jobs.cancel`); ended, what came
 * of it. A coding agent's card adds its laptop (Live or offline), its last three lines, and its
 * permission's Allow and Deny (`jobs.respond`). Detailed lists the job's steps.
 */
import { useNavigate } from "@tanstack/react-router";
import { motion as m } from "motion/react";
import { useState } from "react";
import { activity as act, cards } from "../copy/strings";
import { motion, reduced } from "../design/motion";
import { useLiveNow } from "../services/chat";
import { useGhostExpired, useJob, useJobActions, useJobSteps } from "../services/jobs";
import { useAppData } from "../services/services";
import type { JobItem } from "../screens/chat/thread";
import { useReducedMotion } from "../shell/useReducedMotion";
import { sharedClock } from "../store/clock";
import { elapsed } from "../store/selectors/activity";
import * as s from "./job.css";

const t = cards.job;
/** A coding agent's card shows this many of its latest lines. */
export const TAIL_LINES = 3;

type Obj = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const ACTIVE: ReadonlySet<string> = new Set(["queued", "running", "needs_input"]);
const STATES: ReadonlySet<string> = new Set(Object.keys(t.state));
type State = keyof typeof t.state;
const TONE: Record<State, string> = { queued: "live", running: "live", needs_input: "needs", done: "good", failed: "bad", cancelled: "quiet" };

interface Props {
  item: JobItem;
  /** The Core job this call made, once known (`bindJobs`). */
  jobId: string | undefined;
  detail: string;
}

export function JobCard({ item, jobId, detail }: Props) {
  const job = useJob(jobId);
  const reducedMotion = useReducedMotion();
  const [since] = useState(() => sharedClock().now());
  const state = job ? str(job.state) : "";
  const known = STATES.has(state) ? (state as State) : undefined;
  const ghost = known === undefined;
  const expired = useGhostExpired(since, ghost && !item.failed);
  const didntStart = ghost && (item.failed || expired);
  const title = str(job?.title) || item.title;
  const coding = item.coding || str(job?.agent) !== "";
  return (
    <m.article
      layoutId={`job:${item.callId}`}
      className={s.job}
      aria-label={title || t.task}
      aria-busy={ghost && !didntStart}
      data-state={known ?? (didntStart ? "failed" : "starting")}
      initial={{ opacity: 0, y: reducedMotion ? 0 : 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reduced(motion.card, reducedMotion)}
    >
      <header className={s.head}>
        <span className={s.kind}>{coding && job ? t.onDevice(str(job.agent_label) || str(job.agent), str(job.device_name)) : t.task}</span>
        {known && <span className={s.chip} data-tone={TONE[known]}>{t.state[known]}</span>}
        {coding && job && known && ACTIVE.has(known) && <DeviceChip online={job.device_online !== false} />}
        {coding && job && known && <OpenCode id={jobId ?? str(job.id)} sid={str(job.session_id)} title={title} />}
      </header>
      {title && <p className={s.title}>{title}</p>}
      {job && known ? (
        <Live job={job} id={jobId ?? str(job.id)} state={known} coding={coding} detail={detail} />
      ) : didntStart ? (
        <>
          <p className={s.status}>{t.didntStart}</p>
          {item.reason && <p className={s.quietLine}>{item.reason}</p>}
        </>
      ) : (
        <p className={s.status}>{t.starting}</p>
      )}
    </m.article>
  );
}

/** A coding job opens in its bot's Code stage, with this session in front (L02). */
function OpenCode({ id, sid, title }: { id: string; sid: string; title: string }) {
  const navigate = useNavigate();
  const botId = useAppData((d) => d.sessionBots[sid]);
  if (!botId || !id) return null;
  return (
    <button
      type="button"
      className={s.open}
      aria-label={t.open(title || t.task)}
      onClick={() => { void navigate({ to: "/team/$botId/task/$kind", params: { botId, kind: "code" }, search: { job: id } }); }}
    >
      {t.openShort}
    </button>
  );
}

function DeviceChip({ online }: { online: boolean }) {
  return <span className={s.chip} data-tone={online ? "live" : "needs"}>{online ? t.live : t.laptopOffline}</span>;
}

function Live({ job, id, state, coding, detail }: { job: Obj; id: string; state: State; coding: boolean; detail: string }) {
  const active = ACTIVE.has(state);
  const actions = useJobActions(id);
  const now = useLiveNow(active);
  const since = typeof job.since === "number" ? job.since : undefined;
  const words = str(job.status) || t.state[state];
  const status = since !== undefined && active && state !== "needs_input" ? act.timed(words, elapsed(now - since)) : words;
  const permission = state === "needs_input" && typeof job.permission === "object" && job.permission !== null;
  const tail = Array.isArray(job.tail) ? job.tail.filter((l): l is string => typeof l === "string").slice(-TAIL_LINES) : [];
  return (
    <>
      {active && !permission && <p className={s.status}>{status}</p>}
      {permission && <p className={s.body}>{str(job.question) || status}</p>}
      {state === "cancelled" && <p className={s.quietLine}>{t.stopped}</p>}
      {state === "failed" && str(job.error) && <p className={s.bad}>{str(job.error)}</p>}
      {state === "done" && str(job.result) && <p className={s.body}>{str(job.result)}</p>}
      {coding && active && tail.length > 0 && (
        <m.ul layoutId={`tail:${id}`} className={s.tail} role="log" aria-label={t.tail}>
          {tail.map((l, i) => <li key={`${String(i)}:${l}`} className={s.tailLine}>{l}</li>)}
        </m.ul>
      )}
      {detail === "detailed" && <Steps id={id} count={typeof job.step_count === "number" ? job.step_count : 0} />}
      {active && (
        <div className={s.actions}>
          {permission && (
            <>
              <button type="button" className={s.deny} onClick={() => { actions.respond(false); }}>{t.deny}</button>
              <button type="button" className={s.allow} onClick={() => { actions.respond(true); }}>{t.allow}</button>
            </>
          )}
          <button type="button" className={s.stop} onClick={actions.stop}>{t.stop}</button>
        </div>
      )}
    </>
  );
}

function Steps({ id, count }: { id: string; count: number }) {
  const { steps } = useJobSteps(id, count, true);
  if (!steps) return null;
  if (steps.length === 0) return <p className={s.quietLine}>{t.noSteps}</p>;
  return (
    <ul className={s.steps} aria-label={t.steps}>
      {steps.map((st) => (
        <li key={`${String(st.seq)}:${st.call_id}`} className={s.step}>
          <span className={s.stepMark} data-ok={st.ok === undefined ? undefined : String(st.ok)} aria-hidden="true">{st.ok === false ? "✕" : st.ended ? "✓" : "•"}</span>
          <span>{st.status || st.tool}</span>
        </li>
      ))}
    </ul>
  );
}
