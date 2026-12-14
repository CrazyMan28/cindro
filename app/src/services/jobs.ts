/**
 * Job cards (S07): which Core job each `start_job` call is, the job as the store holds it (or as
 * `jobs.get` gives it once the store has let it go), its steps for Detailed, Stop and a coding
 * agent's Allow/Deny, and the ghost's 20 s wait, timed on the shared clock.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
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

/** The job's steps (Detailed only), read again whenever Core's step count moves. */
export function useJobSteps(id: string | undefined, count: number, enabled: boolean) {
  const q = useCoreQuery(qk.jobSteps(id ?? "", count), (link) => link.call("jobs.get", { id: id ?? "" }), { when: enabled && id !== undefined });
  return { steps: q.data?.job.steps, loading: q.isPending && enabled };
}

/** Stop the job, and answer a coding agent's permission. Nothing changes until Core's job.changed. */
export function useJobActions(id: string | undefined) {
  const { link } = useServices();
  const { show } = useToasts();
  const stop = useCallback(() => {
    if (!link || id === undefined) return;
    link.call("jobs.cancel", { id }).catch(() => { show(cards.job.stopFailed); });
  }, [link, id, show]);
  const respond = useCallback((allow: boolean) => {
    if (!link || id === undefined) return;
    link.call("jobs.respond", { id, allow }).catch(() => { show(cards.job.answerFailed); });
  }, [link, id, show]);
  return useMemo(() => ({ stop, respond }), [stop, respond]);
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
