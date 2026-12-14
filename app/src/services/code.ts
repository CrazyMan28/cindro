/**
 * L02 the Code stage (PLAN L02 build notes): the bot's coding sessions (its chat's CLI jobs), a
 * terminal made from the job's steps (Core sends no byte stream), and telling the agent
 * something (`jobs.message`, which Core takes before the laptop has it).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { stageWords } from "../copy/strings";
import { wait } from "../design/motion";
import { CoreError } from "../protocol/contractA/errors";
import type { JobStep } from "../protocol/contractA/methods/jobs";
import { qk } from "../query/keys";
import type { Job } from "../store/ingest";
import { useCoreQuery } from "./coreQuery";
import { useAppData, useServices } from "./services";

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

/** The terminal's lines from the steps, oldest first; a step's input only in Detailed. */
export function termLines(steps: readonly Stepish[], detailed: boolean): string[] {
  const out: string[] = [];
  for (const s of [...steps].sort((a, b) => num(a.seq) - num(b.seq))) {
    const tool = str(s.tool);
    const output = str(s.output);
    if (tool === "message") {
      out.push(...linesOf(output || str(s.status)));
    } else if (tool === "user") {
      out.push(...saidLines(output || str(s.status)));
    } else {
      out.push(`▸ ${oneLine(str(s.status) || tool)}`);
      const input = detailed ? inputLine(s.args) : undefined;
      if (input) out.push(`  ${input}`);
      if (output) out.push(...linesOf(output).map((l) => `  ${l}`));
    }
  }
  return out;
}

/** The job's state in words. */
export function jobStateWord(state: string): string {
  return t.state[state] ?? state;
}

/** Whether what you said has reached the agent: a `user` step carries it. */
export function saidArrived(text: string, steps: readonly Stepish[]): boolean {
  const want = text.trim();
  return steps.some((s) => s.tool === "user" && (str(s.output).trim() === want || str(s.status).trim() === want));
}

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

/** The bot's one chat: as the store learned it, else Core's answer (the same read the chat page makes). */
export function useStandingSession(botId: string): { sid: string | undefined; known: boolean } {
  const held = useAppData((d) => Object.entries(d.sessionBots).find(([, b]) => b === botId)?.[0]);
  const q = useCoreQuery(qk.standing(botId), (link) => link.call("bots.standing", { id: botId }), { when: held === undefined });
  const sid = held ?? q.data?.session_id;
  return { sid, known: sid !== undefined || q.isError };
}

/**
 * The bot's coding sessions: its chat's jobs (read once with `jobs.list {session_id}`, so ended
 * ones show too), kept current by `job.changed` in the store.
 */
export function useCodingJobs(botId: string): { jobs: Job[]; loaded: boolean } {
  const { sid, known } = useStandingSession(botId);
  const q = useCoreQuery(qk.botJobs(sid ?? ""), (link) => link.call("jobs.list", { session_id: sid ?? "" }), { when: sid !== undefined });
  const all = useAppData((d) => d.jobs);
  const jobs = useMemo(() => codingJobs(Object.values(all), sid), [all, sid]);
  return { jobs, loaded: q.data !== undefined || jobs.length > 0 || (known && sid === undefined) || q.isError };
}

const TERM_STEPS = 200;

/** The job's last 200 steps, read again whenever Core's step count moves; the last read stays shown meanwhile. */
export function useTermSteps(id: string | undefined, count: number): { steps: Stepish[] | undefined } {
  const q = useCoreQuery(qk.jobTerm(id ?? "", count), (link) => link.call("jobs.get", { id: id ?? "", last: TERM_STEPS }), { when: id !== undefined });
  const fresh = q.data?.job.steps as Stepish[] | undefined;
  const [kept, setKept] = useState<{ id: string | undefined; steps: Stepish[] | undefined }>({ id, steps: fresh });
  if (fresh && (kept.steps !== fresh || kept.id !== id)) setKept({ id, steps: fresh });
  else if (!fresh && kept.id !== id) setKept({ id, steps: undefined });
  return { steps: fresh ?? (kept.id === id ? kept.steps : undefined) };
}

export interface Said {
  key: number;
  text: string;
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
  const pending = useMemo(() => said.filter((s) => !saidArrived(s.text, steps ?? [])), [said, steps]);

  const send = useCallback(
    async (text: string): Promise<boolean> => {
      const body = text.trim();
      if (!link || !id || !body) return false;
      setError(undefined);
      try {
        await link.call("jobs.message", { id, text: body });
      } catch (e) {
        setError(codeRefusal(e, agent));
        return false;
      }
      const key = ++next.current;
      setSaid((l) => [...l, { key, text: body, late: false }]);
      timers.current.set(
        key,
        setTimeout(() => {
          timers.current.delete(key);
          setSaid((l) => l.map((s) => (s.key === key ? { ...s, late: true } : s)));
        }, wait("sentCheck")),
      );
      return true;
    },
    [link, id, agent],
  );

  return { send, pending, late: pending.some((s) => s.late), error };
}
