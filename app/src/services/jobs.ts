/**
 * Job cards (S07): which Core job each `start_job` call is, the job as the store holds it (or as
 * `jobs.get` gives it once the store has let it go), its steps for Detailed, Stop and a coding
 * agent's Allow/Deny, and the ghost's 20 s wait, timed on the shared clock.
 */
import { useCallback, useMemo, useSyncExternalStore } from "react";
import { cards } from "../copy/strings";
import { qk } from "../query/keys";
import type { Item, JobItem } from "../screens/chat/thread";
import { sharedClock } from "../store/clock";
import type { Job } from "../store/ingest";
import { useCoreQuery } from "./coreQuery";
import { useAppData, useServices, useToasts } from "./services";

/** A ghost with no job this long after this app first drew it didn't start. */
export const GHOST_WAIT_MS = 20_000;

type Obj = Record<string, unknown>;

/**
 * Each job card's job id. The call's result names it; before the result, the job Core announced
 * for this chat with the same title that no other card has, oldest first.
 */
export function bindJobs(items: readonly JobItem[], jobs: Readonly<Record<string, Job>>, sid: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  const taken = new Set<string>();
  for (const i of items) {
    if (i.jobId === undefined) continue;
    out.set(i.callId, i.jobId);
    taken.add(i.jobId);
  }
  const mine = Object.values(jobs).filter((j) => j.session_id === sid).sort((a, b) => a.since - b.since || a.seenAt - b.seenAt);
  for (const i of items) {
    if (i.jobId !== undefined || i.failed) continue;
    const j = mine.find((x) => x.title === i.title && !taken.has(x.id));
    if (!j) continue;
    out.set(i.callId, j.id);
    taken.add(j.id);
  }
  return out;
}

/** `bindJobs` over a thread's items and the store's jobs. */
export function useJobBindings(items: readonly Item[], sid: string | undefined): Map<string, string> {
  const jobs = useAppData((d) => d.jobs);
  return useMemo(() => bindJobs(items.filter((i): i is JobItem => i.type === "job"), jobs, sid), [items, jobs, sid]);
}

/** The job behind a card: the store's, else `jobs.get`'s (an older job the store no longer has). */
export function useJob(id: string | undefined): Obj | undefined {
  const held = useAppData((d) => (id === undefined ? undefined : d.jobs[id]));
  const q = useCoreQuery(qk.job(id ?? ""), (link) => link.call("jobs.get", { id: id ?? "" }), { when: id !== undefined && held === undefined });
  return held ?? q.data?.job;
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

/**
 * Whether a ghost has waited too long: 20 s by the shared clock since `since`. The clock is only
 * listened to while it is still waiting.
 */
export function useGhostExpired(since: number, waiting: boolean): boolean {
  const subscribe = useCallback(
    (changed: () => void) => {
      if (!waiting) return () => undefined;
      const off = sharedClock().subscribe((t) => {
        if (t - since >= GHOST_WAIT_MS) {
          off();
          changed();
        }
      });
      return off;
    },
    [since, waiting],
  );
  return useSyncExternalStore(subscribe, () => waiting && sharedClock().now() - since >= GHOST_WAIT_MS, () => false);
}
