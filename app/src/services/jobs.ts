/**
 * Job cards (S07): which Core job each `start_job` call is, the job as the store holds it (or as
 * `jobs.get` gives it once the store has let it go), its steps for Detailed, Stop and a coding
 * agent's Allow/Deny, and the ghost's 20 s wait, timed on the shared clock.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { cards } from "../copy/strings";
import { wait } from "../design/motion";
import { qk } from "../query/keys";
import type { Item, JobItem } from "../screens/chat/thread";
import { sharedClock } from "../store/clock";
import type { Job } from "../store/ingest";
import { useCoreQuery } from "./coreQuery";
import { useAppData, useServices, useToasts } from "./services";

/** A ghost with no job this long after this app first drew it didn't start. */
export const GHOST_WAIT_MS = 20_000;

type Obj = Record<string, unknown>;

/** A title as Core stores it: spaces collapsed, trimmed, at most 80 characters. */
export const normTitle = (t: string): string => t.replace(/\s+/g, " ").trim().slice(0, 80);

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined);

/**
 * Each job card's job id, by the card's row key. The call's result names it; before the result,
 * the oldest job (by Core's `created`) of this chat with the same title that no other card has,
 * and that Core made at or after the call (Core's clock on both sides). So a retry never takes
 * the failed job of the call before it, and a new call never takes an older job whose own call
 * is paged out.
 */
export function bindJobs(items: readonly JobItem[], jobs: Readonly<Record<string, Job>>, sid: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  const taken = new Set<string>();
  for (const i of items) {
    if (i.jobId === undefined) continue;
    out.set(i.key, i.jobId);
    taken.add(i.jobId);
  }
  const created = (j: Job) => num(j.created) ?? j.since;
  const mine = Object.values(jobs).filter((j) => j.session_id === sid).sort((a, b) => created(a) - created(b) || a.seenAt - b.seenAt);
  for (const i of items) {
    if (i.jobId !== undefined || i.failed) continue;
    const title = normTitle(i.title);
    const j = mine.find((x) => {
      if (taken.has(x.id) || normTitle(x.title) !== title) return false;
      const made = num(x.created);
      const ended = num(x.ended);
      return (made === undefined || made >= i.at) && (ended === undefined || ended >= i.at);
    });
    if (!j) continue;
    out.set(i.key, j.id);
    taken.add(j.id);
  }
  return out;
}

/** `bindJobs` over a thread's items and the store's jobs. */
export function useJobBindings(items: readonly Item[], sid: string | undefined): Map<string, string> {
  const jobs = useAppData((d) => d.jobs);
  return useMemo(() => bindJobs(items.filter((i): i is JobItem => i.type === "job"), jobs, sid), [items, jobs, sid]);
}

/**
 * The job behind a card: the store's, else `jobs.get`'s (an older job the store no longer has).
 * Core may announce a job just after the call's result names it, so the read waits `jobLookup`
 * on the shared clock first. An answer is dropped once the store holds the job, so a card never
 * falls back to an old snapshot (a "running" job with a live Stop) when the store lets it go.
 */
export function useJob(id: string | undefined): Obj | undefined {
  const held = useAppData((d) => (id === undefined ? undefined : d.jobs[id]));
  const missing = id !== undefined && held === undefined;
  const [mark, setMark] = useState(() => ({ id, at: sharedClock().now() }));
  if (mark.id !== id) setMark({ id, at: sharedClock().now() });
  const waited = useWaited(mark.at, wait("jobLookup"), missing);
  const client = useQueryClient();
  useEffect(() => {
    if (id !== undefined && held !== undefined) client.removeQueries({ queryKey: qk.job(id), exact: true });
  }, [client, id, held]);
  const q = useCoreQuery(qk.job(id ?? ""), (link) => link.call("jobs.get", { id: id ?? "" }), { when: missing && waited });
  return held ?? (missing ? q.data?.job : undefined);
}

/**
 * The job's steps (Detailed only): one query per job, read again in place whenever `rev` moves
 * (Core's step count, the job's state or its status time), so the list never blinks and a step
 * that ends without the count moving is still read.
 */
export function useJobSteps(id: string | undefined, rev: string, enabled: boolean) {
  const client = useQueryClient();
  const q = useCoreQuery(qk.jobSteps(id ?? ""), (link) => link.call("jobs.get", { id: id ?? "" }), { when: enabled && id !== undefined });
  const seen = useRef(rev);
  useEffect(() => {
    if (seen.current === rev) return;
    seen.current = rev;
    if (enabled && id !== undefined) void client.invalidateQueries({ queryKey: qk.jobSteps(id), exact: true });
  }, [client, rev, enabled, id]);
  return { steps: q.data?.job.steps, loading: q.isPending && enabled };
}

export interface JobActions {
  stop: () => void;
  /** Answer the permission `ask` (its identity: a new ask can be answered again). */
  respond: (allow: boolean, ask: string) => void;
  /** Stop was pressed and Core hasn't refused: "Stopping…" until the job ends. */
  stopping: boolean;
  /** The answer sent to `ask`, while Core hasn't refused it. */
  answered: (ask: string) => "allow" | "deny" | undefined;
}

/**
 * Stop the job, and answer a coding agent's permission. A press shows at once (BRIEF §4: within
 * 100 ms): Stop reads "Stopping…" and Allow/Deny "Allowing…"/"Denying…", and nothing can be sent
 * twice, until Core's job.changed moves the job on, or Core refuses (a toast, and the buttons back).
 */
export function useJobActions(id: string | undefined): JobActions {
  const { link } = useServices();
  const { show } = useToasts();
  const [stopping, setStopping] = useState(false);
  const [answer, setAnswer] = useState<{ ask: string; allow: boolean } | undefined>(undefined);
  const stop = useCallback(() => {
    if (!link || id === undefined) return;
    setStopping(true);
    link.call("jobs.cancel", { id }).catch(() => {
      setStopping(false);
      show(cards.job.stopFailed);
    });
  }, [link, id, show]);
  // What was sent, read synchronously: two quick presses must never send two answers.
  const sentFor = useRef<string | undefined>(undefined);
  const respond = useCallback((allow: boolean, ask: string) => {
    if (!link || id === undefined || sentFor.current === ask) return;
    sentFor.current = ask;
    setAnswer({ ask, allow });
    link.call("jobs.respond", { id, allow }).catch(() => {
      sentFor.current = undefined;
      setAnswer(undefined);
      show(cards.job.answerFailed);
    });
  }, [link, id, show]);
  const answered = useCallback((ask: string) => (answer?.ask === ask ? (answer.allow ? "allow" : "deny") : undefined), [answer]);
  return useMemo(() => ({ stop, respond, stopping, answered }), [stop, respond, stopping, answered]);
}

/** Try again: one plain message asking the bot to start the task again (sent once per card). */
export function useRetryJob(sid: string | undefined, title: string): { retry: () => void; sent: boolean } {
  const { link } = useServices();
  const { show } = useToasts();
  const [sent, setSent] = useState(false);
  const once = useRef(false);
  const retry = useCallback(() => {
    if (!link || sid === undefined || once.current) return;
    once.current = true;
    setSent(true);
    link.send({ session_id: sid, text: cards.job.retryMessage(title) }).catch(() => {
      once.current = false;
      setSent(false);
      show(cards.failed);
    });
  }, [link, sid, title, show]);
  return { retry, sent };
}

/** Words written for the bot, not the user: tool names, `snake_case` arguments, orders to the model. */
const FOR_THE_BOT = /\b[a-z]+_[a-z_]+\b|Settings →|\bTell the user\b|\bdo not list\b|\bthe user\b/;

/** One sentence at a time (Core's text ends sentences with ". "). */
const sentences = (text: string): string[] => text.split(/(?<=[.!?])\s+/).map((x) => x.trim()).filter((x) => x !== "");

export const sentenceCase = (text: string): string => text.replace(/^\s*([a-z])/, (_m, c: string) => c.toUpperCase());

export interface PlainReason {
  /** What to show in Simple, if anything is fit to show. */
  words: string | undefined;
  /** An in-place fix Core's reason points at. */
  fix: "connected" | undefined;
}

/**
 * Core's reason or error in plain words for Simple (S07, glossary, no dead ends): its known cases
 * mapped to the app's own words and fix, else only the sentences written for a person (they start
 * with a capital and name no tool or argument), with "coding session" said as "coding agent".
 */
export function plainReason(text: string | undefined): PlainReason {
  if (!text) return { words: undefined, fix: undefined };
  if (/no laptop with coding agents is online/i.test(text)) return { words: cards.job.noLaptop, fix: "connected" };
  const kept: string[] = [];
  for (const x of sentences(text)) {
    if (FOR_THE_BOT.test(x) || !/^[A-Z"“]/.test(x)) break;
    kept.push(x.replace(/\bcoding session\b/g, "coding agent"));
  }
  return { words: kept.length > 0 ? kept.join(" ") : undefined, fix: undefined };
}

/** Whether `ms` has passed on the shared clock since `since`; the clock is only listened to while `waiting`. */
export function useWaited(since: number, ms: number, waiting: boolean): boolean {
  const subscribe = useCallback(
    (changed: () => void) => {
      if (!waiting) return () => undefined;
      const off = sharedClock().subscribe((t) => {
        if (t - since >= ms) {
          off();
          changed();
        }
      });
      return off;
    },
    [since, ms, waiting],
  );
  return useSyncExternalStore(subscribe, () => waiting && sharedClock().now() - since >= ms, () => false);
}

/** Whether a ghost has waited too long: 20 s by the shared clock since `since`. */
export function useGhostExpired(since: number, waiting: boolean): boolean {
  return useWaited(since, GHOST_WAIT_MS, waiting);
}

const ACTIVE_STATES: ReadonlySet<string> = new Set(["queued", "running", "needs_input"]);

/** How many of this chat's jobs are still going. */
export function useActiveJobs(sid: string | undefined): number {
  return useAppData((d) => (sid === undefined ? 0 : Object.values(d.jobs).filter((j) => j.session_id === sid && ACTIVE_STATES.has(j.state)).length));
}

/**
 * The status line's Stop (S07, DESIGN 10.5.5): `session.cancel` stops the turn and every job of
 * the chat. It reads "Stopping…" from the press until none of the chat's jobs is left, or Core
 * refuses (a toast, and Stop again).
 */
export function useChatStop(sid: string | undefined): { stop: () => void; stopping: boolean; active: number } {
  const active = useActiveJobs(sid);
  const { link } = useServices();
  const { show } = useToasts();
  const [pressed, setPressed] = useState(false);
  if (pressed && active === 0) setPressed(false);
  const stop = useCallback(() => {
    if (!link || sid === undefined) return;
    setPressed(true);
    link.call("session.cancel", { session_id: sid }).catch(() => {
      setPressed(false);
      show(cards.job.stopFailed);
    });
  }, [link, sid, show]);
  return { stop, stopping: pressed, active };
}

/**
 * The status line's jump (S07, DESIGN §5): the newest card in the thread whose job is still going,
 * and whether one of them waits on a permission.
 */
export function useLiveCards(items: readonly Item[], bound: ReadonlyMap<string, string>): { newest: string | undefined; waiting: boolean } {
  const jobs = useAppData((d) => d.jobs);
  return useMemo(() => {
    let newest: string | undefined;
    let waiting = false;
    for (const i of items) {
      if (i.type !== "job") continue;
      const id = bound.get(i.key);
      const j = id === undefined ? undefined : jobs[id];
      if (!j || !ACTIVE_STATES.has(j.state)) continue;
      newest = i.key;
      if (j.state === "needs_input" && j.permission !== undefined) waiting = true;
    }
    return { newest, waiting };
  }, [items, bound, jobs]);
}

/** Cards this app has drawn: a card the virtual list draws again (scrolled back) doesn't arrive again. */
const drawn = new Set<string>();

/** True the first time this app draws the card `key` (DESIGN 7.3's enter plays then only). */
export function useFirstDraw(key: string): boolean {
  const [first] = useState(() => {
    const fresh = !drawn.has(key);
    drawn.add(key);
    return fresh;
  });
  return first;
}
