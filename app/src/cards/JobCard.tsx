/**
 * A task a bot started (S07, FEATURES A.jobs-workers, P.job-cards-stop, P.coding-workers). It is
 * one element from the bot's `start_job` call to the job's end: a ghost ("Starting") that fills in
 * place when Core's job is known (the same `layoutId`), or says it didn't start, why in plain
 * words, and offers Try again (and the fix, when Core's reason names one). Live, it shows the
 * job's state, its status with a timer, and Stop (this job only, `jobs.cancel`); ended, what came
 * of it. A coding agent's card adds a terminal icon, "agent · repo · laptop · no window", Live or
 * Laptop offline, its last three lines, and its permission's Allow and Deny (`jobs.respond`).
 * Every press shows at once ("Stopping…", "Allowing…"). Detailed lists the job's steps and Core's
 * own words.
 */
import { Link } from "@tanstack/react-router";
import { motion as m } from "motion/react";
import { useState } from "react";
import { activity as act, cards } from "../copy/strings";
import { motion, reduced } from "../design/motion";
import { useLiveNow } from "../services/chat";
import { plainReason, sentenceCase, useGhostExpired, useJob, useJobActions, useJobSteps, useRetryJob } from "../services/jobs";
import type { JobItem } from "../screens/chat/thread";
import { useReducedMotion } from "../shell/useReducedMotion";
import { sharedClock } from "../store/clock";
import { elapsed, STILL_WORKING_MS } from "../store/selectors/activity";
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
const MODES: ReadonlySet<string> = new Set(Object.keys(t.mode));

interface Props {
  item: JobItem;
  /** The Core job this call made, once known (`bindJobs`). */
  jobId: string | undefined;
  detail: string;
  /** The chat, for Try again. */
  sid: string | undefined;
}

export function JobCard({ item, jobId, detail, sid }: Props) {
  const job = useJob(jobId);
  const reducedMotion = useReducedMotion();
  // From the call (Core logged it), so a card scrolled back into view or a reload never restarts the wait.
  const [since] = useState(() => Math.min(item.at, sharedClock().now()));
  const state = job ? str(job.state) : "";
  const known = STATES.has(state) ? (state as State) : undefined;
  const ghost = known === undefined;
  const expired = useGhostExpired(since, ghost && !item.failed && !item.ended);
  const didntStart = ghost && (item.failed || item.ended || expired);
  const title = str(job?.title) || item.title;
  const coding = item.coding || str(job?.agent) !== "";
  const active = known !== undefined && ACTIVE.has(known);
  // A live coding card's device chip says Live or Laptop offline; a second "Working" chip only repeats it.
  const chip = known !== undefined && !(coding && active && known !== "needs_input");
  return (
    <m.article
      layoutId={`job:${item.key}`}
      className={s.job}
      data-item-key={item.key}
      tabIndex={-1}
      aria-label={title || t.task}
      aria-busy={ghost && !didntStart}
      data-state={known ?? (didntStart ? "failed" : "starting")}
      initial={{ opacity: 0, y: reducedMotion ? 0 : 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reduced(motion.card, reducedMotion)}
    >
      <header className={s.head}>
        {coding && <TerminalIcon />}
        <span className={s.kind}>{coding && job ? codingHead(job) : t.task}</span>
        {chip && <span className={s.chip} data-tone={TONE[known]}>{t.state[known]}</span>}
        {didntStart && <span className={s.chip} data-tone="bad">{t.didntStart}</span>}
        {coding && job && active && <DeviceChip online={job.device_online !== false} />}
      </header>
      {title && <p className={s.title}>{title}</p>}
      {job && known ? (
        <Live job={job} id={jobId ?? str(job.id)} state={known} coding={coding} detail={detail} sid={sid} title={title} />
      ) : didntStart ? (
        <DidntStart reason={item.reason} detail={detail} sid={sid} title={title} />
      ) : (
        <p className={s.status}>{t.starting}</p>
      )}
    </m.article>
  );
}

/** "Claude Code · cindro · Work laptop · no window · Asks first" (DESIGN 10.5.6). */
function codingHead(job: Obj): string {
  const mode = str(job.mode);
  const parts = [str(job.agent_label) || str(job.agent), str(job.repo), str(job.device_name), t.noWindow, MODES.has(mode) ? t.mode[mode as keyof typeof t.mode] : ""];
  return parts.filter((p) => p !== "").join(" · ");
}

function TerminalIcon() {
  return (
    <svg className={s.icon} data-icon="terminal" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <path d="m7 9 3 3-3 3M12.5 15H17" />
    </svg>
  );
}

function DeviceChip({ online }: { online: boolean }) {
  return <span className={s.chip} data-tone={online ? "live" : "needs"}>{online ? t.live : t.laptopOffline}</span>;
}

/** Core's reason in plain words (Simple) or its own words (Detailed), its fix, and Try again. */
function Reason({ text, detail }: { text: string | undefined; detail: string }) {
  const plain = plainReason(text);
  const words = detail === "detailed" && text ? sentenceCase(text) : plain.words;
  return (
    <>
      {words && <p className={s.quietLine}>{words}</p>}
      {plain.fix === "connected" && (
        <Link className={s.fixLink} to="." search={(prev) => ({ ...prev, sheet: "connected" as const })} state={(prev) => ({ ...prev, layer: "sheet" })}>
          {t.openConnected}
        </Link>
      )}
    </>
  );
}

function TryAgain({ sid, title }: { sid: string | undefined; title: string }) {
  const { retry, sent } = useRetryJob(sid, title);
  return (
    <div className={s.actions}>
      <button type="button" className={s.allow} disabled={sent} onClick={retry}>
        {sent ? t.retried : t.tryAgain}
      </button>
    </div>
  );
}

function DidntStart({ reason, detail, sid, title }: { reason: string | undefined; detail: string; sid: string | undefined; title: string }) {
  return (
    <>
      <Reason text={reason} detail={detail} />
      <TryAgain sid={sid} title={title} />
    </>
  );
}

interface LiveProps {
  job: Obj;
  id: string;
  state: State;
  coding: boolean;
  detail: string;
  sid: string | undefined;
  title: string;
}

/** The live status: Core's words with a timer, or how long it has run; "Still working" after 30 s of quiet. */
function statusLine(job: Obj, state: State, now: number): string {
  const since = typeof job.since === "number" ? job.since : undefined;
  const heard = typeof job.seenAt === "number" ? job.seenAt : since;
  const words = str(job.status);
  // The laptop is away: the clock stops with it.
  if (since === undefined || state === "needs_input" || job.device_online === false) return words || t.state[state];
  const time = elapsed(now - since);
  if (heard !== undefined && now - heard >= STILL_WORKING_MS) return act.stillWorking(time);
  return words ? act.timed(words, time) : t.runningFor(time);
}

function Live({ job, id, state, coding, detail, sid, title }: LiveProps) {
  const active = ACTIVE.has(state);
  const actions = useJobActions(id);
  const now = useLiveNow(active);
  const permission = state === "needs_input" && typeof job.permission === "object" && job.permission !== null;
  const ask = permission ? JSON.stringify(job.permission) : "";
  const answered = permission ? actions.answered(ask) : undefined;
  const tail = Array.isArray(job.tail) ? job.tail.filter((l): l is string => typeof l === "string").slice(-TAIL_LINES) : [];
  const stopping = actions.stopping && active;
  const failed = state === "failed";
  const error = str(job.error);
  const result = str(job.result);
  return (
    <>
      {active && !permission && <p className={s.status}>{stopping ? t.stopping : statusLine(job, state, now || sharedClock().now())}</p>}
      {permission && <p className={s.body}>{str(job.question) || str(job.status)}</p>}
      {state === "cancelled" && <p className={s.quietLine}>{t.stopped}</p>}
      {failed && error && (detail === "detailed" ? <p className={s.bad}>{error}</p> : <FailedWords error={error} />)}
      {failed && result && result !== error && <p className={s.body}>{result}</p>}
      {state === "done" && result && <p className={s.body}>{result}</p>}
      {coding && active && tail.length > 0 && (
        <ul className={s.tail} role="log" aria-label={t.tail}>
          {tail.map((l, i) => <li key={`${String(i)}:${l}`} className={s.tailLine}>{l}</li>)}
        </ul>
      )}
      {detail === "detailed" && <Steps id={id} count={typeof job.step_count === "number" ? job.step_count : 0} />}
      {active && !stopping && (
        <div className={s.actions}>
          {permission && answered === undefined && (
            <>
              <button type="button" className={s.deny} onClick={() => { actions.respond(false, ask); }}>{t.deny}</button>
              <button type="button" className={s.allow} onClick={() => { actions.respond(true, ask); }}>{t.allow}</button>
            </>
          )}
          {permission && answered !== undefined && <p className={s.status}>{answered === "allow" ? t.allowing : t.denying}</p>}
          {/* While a permission is asked, Deny is the way out: one main action per card. */}
          {!permission && <button type="button" className={s.stop} onClick={actions.stop}>{t.stop}</button>}
        </div>
      )}
      {failed && <TryAgain sid={sid} title={title} />}
    </>
  );
}

function FailedWords({ error }: { error: string }) {
  const plain = plainReason(error);
  return plain.words ? <p className={s.bad}>{plain.words}</p> : null;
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
