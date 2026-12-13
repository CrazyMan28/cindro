/**
 * The bot's one activity line (ARCHITECTURE 5.1, FEATURES P.activity-status-line). One ladder,
 * highest rung wins:
 *   needs-OK > call > coding event > worker step > start_job label > thinking > done > idle.
 * When a working rung has been silent for 30 s it reads "Still working · m:ss", timed from
 * when that work started.
 */
import { activity as copy } from "../../copy/strings";
import { approvalLive, type AppState, type Job, type SessionView } from "../ingest";

export const STILL_WORKING_MS = 30_000;

export type ActivityKind =
  | "needs_ok" | "call" | "coding" | "step" | "starting" | "thinking" | "still_working" | "done" | "idle";

export interface Activity {
  kind: ActivityKind;
  text: string;
  /** For still_working: when the work started (ms). */
  since?: number;
}

const IDLE: Activity = Object.freeze({ kind: "idle", text: "" });

export function elapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60))}:${String(s % 60).padStart(2, "0")}`;
}

const byTime = <T extends { seenAt: number }>(a: T, b: T) => a.seenAt - b.seenAt;

/** A working rung, unless it has gone quiet for too long. */
function working(kind: ActivityKind, text: string, heardAt: number, since: number, now: number): Activity {
  if (now - heardAt < STILL_WORKING_MS) return { kind, text };
  return { kind: "still_working", text: copy.stillWorking(elapsed(now - since)), since };
}

const jobSince = (j: Job) => (typeof j.started === "number" && j.started > 0 ? j.started : j.seenAt);

export function selectActivity(st: AppState, botId: string, now: number): Activity {
  const sids = new Set(Object.entries(st.sessionBots).filter(([, b]) => b === botId).map(([s]) => s));
  const mine = (sid: string) => sids.has(sid);

  // 1. Something needs the user's OK.
  const approval = Object.values(st.approvals).filter((a) => mine(a.session_id) && approvalLive(a, now)).sort(byTime)[0];
  if (approval) return { kind: "needs_ok", text: approval.question };
  const question = Object.values(st.questions).filter((q) => mine(q.session_id)).sort(byTime)[0];
  if (question) return { kind: "needs_ok", text: question.question };
  const jobs = Object.values(st.jobs).filter((j) => j.active && mine(j.session_id)).sort(byTime);
  const asking = jobs.find((j) => j.state === "needs_input");
  if (asking) return { kind: "needs_ok", text: typeof asking.question === "string" ? asking.question : asking.status };

  // 2. A call.
  const call = Object.values(st.calls).find((c) => c.bot_id === botId && c.state !== "ended");
  if (call) return { kind: "call", text: call.state === "ringing" ? copy.ringing : copy.onCall };

  // 3–5. Work.
  const coding = jobs.filter((j) => j.state === "running" && typeof j.agent === "string" && j.agent !== "").at(-1);
  if (coding) return working("coding", coding.status || coding.title, coding.seenAt, jobSince(coding), now);
  const step = jobs.filter((j) => j.state === "running").at(-1);
  if (step) return working("step", step.status || step.title, step.seenAt, jobSince(step), now);
  const queued = jobs.find((j) => j.state === "queued");
  if (queued) return { kind: "starting", text: queued.title };

  // 6–7. The bot's own turn.
  const sessions = [...sids].map((s) => st.sessions[s]).filter((s): s is SessionView => s !== undefined);
  const turn = sessions.find((s) => s.working);
  if (turn) {
    const text = turn.tool?.status || turn.tool?.label || copy.thinking;
    const heard = turn.lastEventAt ?? now;
    return working("thinking", text, heard, turn.turnStartedAt ?? heard, now);
  }
  if (sessions.some((s) => s.finishedAt !== undefined)) return { kind: "done", text: copy.done };
  return IDLE;
}

/** Memoised per bot: the same object back for the same state within the same second. */
export function makeActivitySelector() {
  const cache = new Map<string, { st: AppState; sec: number; out: Activity }>();
  return (st: AppState, botId: string, now: number): Activity => {
    const sec = Math.floor(now / 1000);
    const hit = cache.get(botId);
    if (hit?.st === st && hit.sec === sec) return hit.out;
    const out = selectActivity(st, botId, now);
    cache.set(botId, { st, sec, out });
    return out;
  };
}
