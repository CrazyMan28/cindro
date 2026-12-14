/**
 * L02 the Code stage (PLAN L02 build notes): the bot's coding sessions (its chat's CLI jobs), a
 * terminal made from the job's steps (Core sends no byte stream), and telling the agent
 * something (`jobs.message`, which Core takes before the laptop has it).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cards, stageWords } from "../copy/strings";
import { wait } from "../design/motion";
import { CoreError } from "../protocol/contractA/errors";
import type { JobStep } from "../protocol/contractA/methods/jobs";
import { qk } from "../query/keys";
import type { Job } from "../store/ingest";
import { useCoreQuery } from "./coreQuery";
import { useAppData, useServices, useToasts } from "./services";

const t = stageWords.code;
type Obj = Record<string, unknown>;
type Stepish = Partial<JobStep> & Obj;

// ── Pure parts ─────────────────────────────────────────────────────────────────────────

/** Bidi overrides, embeddings, isolates and marks, and the interlinear annotation controls: they can reorder what you read. */
const BIDI = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069\uFFF9-\uFFFB]/gu;

/**
 * Text safe to show and to write into a terminal: every control character but tab and newline
 * (C0, DEL and C1, so no 7- or 8-bit escape sequence reaches xterm) and every bidi control
 * removed; line and paragraph separators become newlines.
 */
export function cleanText(s: string): string {
  return s.replace(/[\u2028\u2029]/gu, "\n").replace(/[^\P{Cc}\t\n]/gu, "").replace(BIDI, "");
}

/** The last part of a path (a repo's folder), on any system; never the whole path. */
export function folderName(path: string | undefined): string {
  if (!path) return "";
  const parts = path.split(/[/\\]+/).filter(Boolean);
  return parts.at(-1) ?? "";
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** The bot's coding sessions: its chat's jobs with an agent, active first, then newest. */
export function codingJobs<J extends Obj>(jobs: readonly J[], sid: string | undefined): J[] {
  if (!sid) return [];
  return jobs
    .filter((j) => j.session_id === sid && str(j.agent) !== "")
    .sort((a, b) => Number(b.active === true) - Number(a.active === true) || num(b.created) - num(a.created));
}

const linesOf = (s: string) => cleanText(s).split("\n").map((l) => l.replace(/\s+$/, ""));

/** What you said, as terminal lines: "› " on the first, indented after. */
export function saidLines(text: string): string[] {
  return linesOf(text).map((l, i) => (i === 0 ? `› ${l}` : `  ${l}`));
}

/** A one-line text (a status, a summary) safe to show. */
export const oneLine = (s: string): string => cleanText(s).replace(/\s*\n\s*/g, " ").trim();

/** A step's input in one line (Detailed only): a command as `$ …`, else its JSON. */
function inputLine(args: unknown): string | undefined {
  if (!args || typeof args !== "object") return undefined;
  const a = args as Obj;
  if (Object.keys(a).length === 0) return undefined;
  const cmd = str(a.command);
  return cleanText(cmd ? `$ ${cmd}` : JSON.stringify(a)).replace(/\n/g, " ");
}

/** How a terminal line is drawn: the agent's words, a tool, its input or output, what you said (sent or pending). */
export type TermTone = "say" | "tool" | "input" | "out" | "you" | "pending";

/** One terminal line: `key` is the step's `seq` and the line's place in it, so a new step is appended, never redrawn. */
export interface TermRow {
  key: string;
  text: string;
  tone: TermTone;
}

/** The terminal's rows from the steps, oldest first; a step's input only in Detailed. */
export function termRows(steps: readonly Stepish[], detailed: boolean): TermRow[] {
  const out: TermRow[] = [];
  for (const s of [...steps].sort((a, b) => num(a.seq) - num(b.seq))) {
    const seq = String(num(s.seq));
    let n = 0;
    const add = (texts: readonly string[], tone: TermTone) => {
      for (const text of texts) out.push({ key: `${seq}:${String(n++)}`, text, tone });
    };
    const tool = str(s.tool);
    const output = str(s.output);
    if (tool === "message") {
      add(linesOf(output || str(s.status)), "say");
    } else if (tool === "user") {
      add(saidLines(output || str(s.status)), "you");
    } else {
      add([`▸ ${oneLine(str(s.status) || tool)}`], "tool");
      const input = detailed ? inputLine(s.args) : undefined;
      if (input) add([`  ${input}`], "input");
      if (output) add(linesOf(output).map((l) => `  ${l}`), "out");
    }
  }
  return out;
}

/** The terminal's lines from the steps, oldest first; a step's input only in Detailed. */
export function termLines(steps: readonly Stepish[], detailed: boolean): string[] {
  return termRows(steps, detailed).map((r) => r.text);
}

/** What you said that hasn't reached the agent yet, as pending rows after the steps. */
export function pendingRows(pending: readonly { key: number; text: string }[]): TermRow[] {
  return pending.flatMap((p) => saidLines(p.text).map((text, i) => ({ key: `p${String(p.key)}:${String(i)}`, text, tone: "pending" as const })));
}

/**
 * A line word-wrapped to the terminal's width (xterm would cut words in half). Continuation
 * lines keep the line's indent; a word longer than the width is cut.
 */
const graphemes = (s: string): string[] => Array.from(new Intl.Segmenter().segment(s), (g) => g.segment);

export function wrapLine(text: string, cols: number): string[] {
  if (cols < 8 || graphemes(text).length <= cols) return [text];
  const lead = /^\s*/.exec(text)?.[0] ?? "";
  const indent = lead.length < cols / 2 ? lead : "";
  const out: string[] = [];
  let rest = text;
  while (graphemes(rest).length > cols) {
    const head = graphemes(rest).slice(0, cols).join("");
    // A space right after the width is a boundary too.
    let cut = (head + (graphemes(rest)[cols] ?? "")).lastIndexOf(" ");
    if (cut <= indent.length) cut = head.length;
    out.push(rest.slice(0, cut).replace(/\s+$/, ""));
    rest = indent + rest.slice(cut).replace(/^\s+/, "");
    if (rest.trim() === "") return out;
  }
  out.push(rest);
  return out;
}

/** The job's state in words. */
export function jobStateWord(state: string): string {
  return t.state[state] ?? state;
}

/** Core keeps a `user` step's text cut to this many characters (JobStore truncate). */
const STEP_TEXT_MAX = 4096;

/** Whether a `user` step carries what you said (Core cuts long text to 4096 and adds a note). */
function carries(step: Stepish, text: string): boolean {
  const want = text.trim();
  const got = str(step.output).trim() || str(step.status).trim();
  if (got === want) return true;
  return want.length > STEP_TEXT_MAX && got.startsWith(want.slice(0, STEP_TEXT_MAX));
}

/**
 * What you said that hasn't reached the agent yet: each message is matched by one `user` step
 * newer than the steps seen when it was sent (`after`), and each step answers one message.
 */
export function pendingSaid<S extends { text: string; after: number }>(said: readonly S[], steps: readonly Stepish[]): S[] {
  const used = new Set<number>();
  const users = steps.filter((st) => st.tool === "user").sort((a, b) => num(a.seq) - num(b.seq));
  return said.filter((s) => {
    const hit = users.find((st) => num(st.seq) > s.after && !used.has(num(st.seq)) && carries(st, s.text));
    if (hit) used.add(num(hit.seq));
    return !hit;
  });
}

/** The newest step's number, or 0. */
export const lastSeq = (steps: readonly Stepish[] | undefined): number => (steps ?? []).reduce((m, st) => Math.max(m, num(st.seq)), 0);

/** A refusal in the app's words, by code. */
export function codeRefusal(e: unknown, agent: string): string {
  const code = e instanceof CoreError ? e.code : "";
  if (code === "ended") return t.refused.ended;
  if (code === "bad_request") return t.refused.bad_request(agent);
  if (code === "not_found") return t.refused.not_found;
  if (code === "offline" || code === "closed") return t.refused.offline;
  return stageWords.refused.other ?? "";
}

// ── Hooks ──────────────────────────────────────────────────────────────────────────────

/**
 * The bot's one chat: its bots-list row, else the newest the store learned (the map only grows),
 * else Core's answer (the same read the chat page makes). `failed` when it can't be read.
 */
export function useStandingSession(botId: string): { sid: string | undefined; known: boolean; failed: boolean; retry: () => void } {
  const held = useAppData((d) => Object.entries(d.sessionBots).findLast(([, b]) => b === botId)?.[0]);
  const q = useCoreQuery(qk.standing(botId), (link) => link.call("bots.standing", { id: botId }), { when: held === undefined });
  const sid = held ?? q.data?.session_id;
  const { refetch } = q;
  const retry = useCallback(() => { void refetch(); }, [refetch]);
  return { sid, known: sid !== undefined || q.isSuccess, failed: sid === undefined && q.isError, retry };
}

/**
 * The bot's coding sessions: its chat's jobs, read once with `jobs.list {session_id}` and put in
 * the store (Core's seed lists only active jobs, so this is how ended ones show), kept current by
 * `job.changed`.
 */
export function useCodingJobs(botId: string): { jobs: Job[]; loaded: boolean; failed: boolean; retry: () => void } {
  const { app } = useServices();
  const standing = useStandingSession(botId);
  const { sid } = standing;
  const q = useCoreQuery(
    qk.botJobs(sid ?? ""),
    async (link) => {
      const params = { session_id: sid ?? "" };
      const r = await link.call("jobs.list", params);
      app.getState().applyResult("jobs.list", params, r);
      return r;
    },
    { when: sid !== undefined },
  );
  const all = useAppData((d) => d.jobs);
  const jobs = useMemo(() => codingJobs(Object.values(all), sid), [all, sid]);
  const failed = standing.failed || (q.isError && jobs.length === 0);
  const { refetch } = q;
  const retryStanding = standing.retry;
  const retry = useCallback(() => {
    if (sid === undefined) retryStanding();
    else void refetch();
  }, [sid, retryStanding, refetch]);
  return { jobs, loaded: q.data !== undefined || jobs.length > 0 || (standing.known && sid === undefined), failed, retry };
}

/** What moves when a job's terminal has something new: a new step, or output filled into one (same count). */
export function termMark(job: Obj): string {
  const tail: unknown = Array.isArray(job.tail) ? (job.tail as unknown[]).at(-1) : undefined;
  return JSON.stringify([num(job.step_count), num(job.status_at), str(job.state), typeof tail === "string" ? tail : "", str(job.latest_output).length]);
}

const TERM_STEPS = 200;

/**
 * The job's last 200 steps, read again whenever its terminal mark moves (a new step, or a tool's
 * output arriving: Core leaves the step count alone then); the last read stays shown meanwhile and
 * older reads are dropped at once (they are big).
 */
export function useTermSteps(id: string | undefined, mark: string): { steps: Stepish[] | undefined } {
  const q = useCoreQuery(qk.jobTerm(id ?? "", mark), (link) => link.call("jobs.get", { id: id ?? "", last: TERM_STEPS }), { when: id !== undefined, gcTime: 0 });
  const fresh = q.data?.job.steps as Stepish[] | undefined;
  const [kept, setKept] = useState<{ id: string | undefined; steps: Stepish[] | undefined }>({ id, steps: fresh });
  if (fresh && (kept.steps !== fresh || kept.id !== id)) setKept({ id, steps: fresh });
  else if (!fresh && kept.id !== id) setKept({ id, steps: undefined });
  return { steps: fresh ?? (kept.id === id ? kept.steps : undefined) };
}

export interface Said {
  key: number;
  text: string;
  /** The newest step's number when it was sent: only a newer `user` step can carry it. */
  after: number;
  /** Sent 15 s ago and still not among the steps. */
  late: boolean;
}

/**
 * Tell the agent something. What you said shows (pending) until a `user` step carries it; 15 s
 * without one says it may not have arrived (Core never reports a failed delivery).
 */
export function useTellAgent(id: string | undefined, agent: string, steps: readonly Stepish[] | undefined) {
  const { link } = useServices();
  const [said, setSaid] = useState<Said[]>([]);
  const [error, setError] = useState<string | undefined>(undefined);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const next = useRef(0);
  useEffect(() => {
    const all = timers.current;
    return () => {
      for (const tm of all.values()) clearTimeout(tm);
      all.clear();
    };
  }, []);
  // A new session starts with nothing said.
  const [forId, setForId] = useState(id);
  if (forId !== id) {
    setForId(id);
    setSaid([]);
    setError(undefined);
  }
  const pending = useMemo(() => pendingSaid(said, steps ?? []), [said, steps]);

  const send = useCallback(
    async (text: string): Promise<boolean> => {
      const body = text.trim();
      if (!link || !id || !body) return false;
      const after = lastSeq(steps);
      setError(undefined);
      try {
        await link.call("jobs.message", { id, text: body });
      } catch (e) {
        setError(codeRefusal(e, agent));
        return false;
      }
      const key = ++next.current;
      setSaid((l) => [...l, { key, text: body, after, late: false }]);
      timers.current.set(
        key,
        setTimeout(() => {
          timers.current.delete(key);
          setSaid((l) => l.map((s) => (s.key === key ? { ...s, late: true } : s)));
        }, wait("sentCheck")),
      );
      return true;
    },
    [link, id, agent, steps],
  );

  /** Sends again what may not have arrived (each once more, in order). */
  const resend = useCallback(async () => {
    const late = pending.filter((s) => s.late);
    if (late.length === 0) return;
    const keys = new Set(late.map((s) => s.key));
    setSaid((l) => l.filter((s) => !keys.has(s.key)));
    for (const s of late) {
      const tm = timers.current.get(s.key);
      if (tm) clearTimeout(tm);
      timers.current.delete(s.key);
      if (!(await send(s.text))) return;
    }
  }, [pending, send]);

  return { send, resend, pending, late: pending.some((s) => s.late), error };
}

/**
 * Allow or Deny the agent's permission (`jobs.respond`): answered once, shown as sent at once
 * (a second press sends nothing); a failure says so and offers the buttons again.
 */
export function useAnswer(id: string) {
  const { link } = useServices();
  const { show } = useToasts();
  const [sent, setSent] = useState<boolean | undefined>(undefined);
  const busy = useRef(false);
  const answer = useCallback(
    async (allow: boolean) => {
      if (!link || busy.current) return;
      busy.current = true;
      setSent(allow);
      try {
        await link.call("jobs.respond", { id, allow });
      } catch {
        setSent(undefined);
        busy.current = false;
        show(cards.job.answerFailed);
      }
    },
    [link, id, show],
  );
  return { sent, answer };
}

/** Whether one of the bot's coding tasks waits on you (its face shows it truthfully). */
export function useCodeWaiting(botId: string): boolean {
  return useAppData((d) => {
    const sids = new Set(Object.entries(d.sessionBots).filter(([, b]) => b === botId).map(([sid]) => sid));
    return Object.values(d.jobs).some((j) => sids.has(j.session_id) && j.state === "needs_input" && str(j.agent) !== "");
  });
}
