/**
 * The bot's one activity line (ARCHITECTURE 5.1, FEATURES P.activity-status-line). One ladder,
 * highest rung wins:
 *   needs-OK > call > coding event > worker step > start_job label > thinking > done > idle.
 * "Done" (or "Stopped", for a turn the user stopped; never "Done", DESIGN 8.2) holds for the
 * doneHold token (DESIGN 8.4), then the line goes idle.
 * When a working rung has been silent for 30 s it reads "Still working · m:ss", timed from
 * when that work started. Every time here is this app's clock (receipt times), never Core's.
 * Core's tool_call has no plain phrase, so a tool call in a turn reads "Thinking"; a start_job
 * call is the Starting rung.
 */
import { activity as copy } from "../../copy/strings";
import { ms } from "../../design/motion";
import { approvalLive, type AppState, type SessionView } from "../ingest";

export const STILL_WORKING_MS = 30_000;

export type ActivityKind =
  | "needs_ok" | "call" | "coding" | "step" | "starting" | "thinking" | "still_working" | "done" | "stopped" | "idle";

export interface Activity {
  kind: ActivityKind;
  text: string;
  /** For the working rungs: when the work started (ms, this app's clock). */
  since?: number;
  /** For starting: the job's title (the ghost job card's heading). */
  title?: string;
}

const IDLE: Activity = Object.freeze({ kind: "idle", text: "" });
const DONE: Activity = Object.freeze({ kind: "done", text: copy.done });
const STOPPED: Activity = Object.freeze({ kind: "stopped", text: copy.stopped });

export function elapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60))}:${String(s % 60).padStart(2, "0")}`;
}

const byTime = <T extends { seenAt: number }>(a: T, b: T) => a.seenAt - b.seenAt;

/** A working rung, unless it has gone quiet for too long. */
function working(kind: ActivityKind, text: string, heardAt: number, since: number, now: number, title?: string): Activity {
  if (now - heardAt >= STILL_WORKING_MS) return { kind: "still_working", text: copy.stillWorking(elapsed(now - since)), since };
  const a: Activity = { kind, text, since };
  if (title !== undefined) a.title = title;
  return a;
}

const TIMED: ReadonlySet<ActivityKind> = new Set(["starting", "step", "coding"]);

/** "<words> · m:ss" split at its timer (the words may be cut, the timer never is). */
export function splitTimed(text: string): { words: string; time: string | undefined } {
  const m = /^([\s\S]*) (· \d+:\d\d)$/.exec(text);
  return m ? { words: m[1] ?? "", time: m[2] } : { words: text, time: undefined };
}

/** The line as shown: a timed rung gets " · m:ss" since its work started (DESIGN 10.5). */
export function formatActivity(a: Activity, now: number): string {
  return a.since !== undefined && TIMED.has(a.kind) ? copy.timed(a.text, elapsed(now - a.since)) : a.text;
}

/** Core's executive bot: asks with no session are its (ControlServer.cpp executiveFaceState). */
export const EXEC_BOT = "exec";

export function selectActivity(st: AppState, botId: string, now: number): Activity {
  const sids = new Set(Object.entries(st.sessionBots).filter(([, b]) => b === botId).map(([s]) => s));
  const mine = (sid: string) => sids.has(sid);
  // A job's worker runs in its own session; what it asks belongs to the job's chat's bot.
  const workerChat = new Map<string, string>();
  for (const j of Object.values(st.jobs)) if (typeof j.worker_session_id === "string" && j.worker_session_id) workerChat.set(j.worker_session_id, j.session_id);
  // A session with no worker job is checked as itself only: "" (no chat) maps to the executive.
  const asksMine = (sid: string) => {
    if (sid === "") return botId === EXEC_BOT;
    const chat = workerChat.get(sid);
    return mine(sid) || (chat !== undefined && mine(chat));
  };

  // 1. Something needs the user's OK.
  const approval = Object.values(st.approvals).filter((a) => asksMine(a.session_id) && approvalLive(a, now)).sort(byTime)[0];
  if (approval) return { kind: "needs_ok", text: approval.question };
  const question = Object.values(st.questions).filter((q) => asksMine(q.session_id)).sort(byTime)[0];
  if (question) return { kind: "needs_ok", text: question.question };
  const jobs = Object.values(st.jobs).filter((j) => j.active && mine(j.session_id)).sort(byTime);
  const asking = jobs.find((j) => j.state === "needs_input");
  if (asking) return { kind: "needs_ok", text: typeof asking.question === "string" ? asking.question : asking.status };

  // 2. A call.
  const call = Object.values(st.calls).find((c) => c.bot_id === botId && c.state !== "ended");
  if (call) return { kind: "call", text: call.state === "ringing" ? copy.ringing : copy.onCall };

  // 3–5. Work.
  const coding = jobs.filter((j) => j.state === "running" && typeof j.agent === "string" && j.agent !== "").at(-1);
  if (coding) return working("coding", coding.status || coding.title, coding.seenAt, coding.since, now);
  const step = jobs.filter((j) => j.state === "running").at(-1);
  if (step) return working("step", step.status || step.title, step.seenAt, step.since, now);

  // 5. A job being started: queued in Core, or the bot's start_job call still in flight.
  const sessions = [...sids].map((s) => st.sessions[s]).filter((s): s is SessionView => s !== undefined);
  const queued = jobs.find((j) => j.state === "queued");
  if (queued) return working("starting", copy.starting, queued.seenAt, queued.since, now, queued.title);
  const starting = sessions.find((s) => s.working && s.tool?.name === "start_job");
  if (starting?.tool) return working("starting", copy.starting, starting.lastEventAt ?? starting.tool.since, starting.tool.since, now, starting.tool.title);

  // 6–7. The bot's own turn.
  const turn = sessions.find((s) => s.working);
  if (turn) {
    const heard = turn.lastEventAt ?? now;
    return working("thinking", copy.thinking, heard, turn.turnStartedAt ?? heard, now);
  }
  // A task the user stopped holds Stopped, even past the bot's own turn that follows (never "Done").
  const stoppedJob = Object.values(st.jobs).filter((j) => j.state === "cancelled" && mine(j.session_id)).reduce((at, j) => Math.max(at, j.since), -Infinity);
  if (now - stoppedJob < ms("doneHold")) return STOPPED;
  let ended: { at: number; out: Activity } | undefined;
  for (const s of sessions) {
    if (s.finishedAt !== undefined && (ended === undefined || s.finishedAt > ended.at)) ended = { at: s.finishedAt, out: DONE };
    if (s.stoppedAt !== undefined && (ended === undefined || s.stoppedAt > ended.at)) ended = { at: s.stoppedAt, out: STOPPED };
  }
  if (ended && now - ended.at < ms("doneHold")) return ended.out;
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
