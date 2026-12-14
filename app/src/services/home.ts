/**
 * Home's data (S02): the routines for Coming up, the setup objectives, what needs you (live to
 * the moment an approval runs out) and a minute clock for the countdowns.
 *
 * Coming up is `schedule.list` alone: for a person it already holds every `checkin.list` row
 * (Core's briefing, recap and prep too). Core sends no event when a routine is added, changed or
 * fires (PLAN S02, Core gaps), so it is refetched once its soonest run has passed and every few
 * minutes. Queries sit under `proactive` and `onboarding`, so `proactive.changed` and
 * `onboarding.changed` refetch them too, and they are saved for offline.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useReducer, useSyncExternalStore } from "react";
import { wait } from "../design/motion";
import type { OnboardingState } from "../protocol/contractA/methods/home";
import { qk } from "../query/keys";
import { comingUp, type NeedsItem, needsYouItems, nextExpiry, setupLeft, type Upcoming } from "../screens/home/model";
import { MINUTE_MS, sharedMinuteClock } from "../store/clock";
import { useCoreQuery } from "./coreQuery";
import { useAppData } from "./services";

/** The longest delay setTimeout keeps (about 24.8 days); later times wait for the next refetch. */
const MAX_DELAY = 2 ** 31 - 1;

const subscribeMinute = (changed: () => void) => sharedMinuteClock().subscribe(changed);

/** Now, re-rendering once a minute on the minute (no animation frames). */
export function useMinuteNow(): number {
  const minute = useSyncExternalStore(subscribeMinute, () => Math.floor(sharedMinuteClock().now() / MINUTE_MS), () => 0);
  return Math.max(sharedMinuteClock().now(), minute * MINUTE_MS);
}

/** Re-renders once at `at` (this app's clock); nothing when `at` is undefined or too far off. */
function useWakeAt(at: number | undefined): void {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (at === undefined) return;
    const delay = Math.max(0, at - Date.now());
    if (delay > MAX_DELAY) return;
    const t = setTimeout(bump, delay);
    return () => { clearTimeout(t); };
  }, [at]);
}

export type Known = "pending" | "error" | "success";

export interface ComingUp {
  items: Upcoming[];
  /** pending before Core has answered, error when it couldn't, success once it has (or a saved answer exists). */
  status: Known;
  /** When Core last said this (this app's clock), or undefined before it has. */
  updatedAt: number | undefined;
  retry: () => void;
}

/** The next routines, reminders and briefings, soonest first (`schedule.list`). */
export function useComingUp(now: number): ComingUp {
  const client = useQueryClient();
  const q = useCoreQuery(qk.schedules(), (link) => link.call("schedule.list", {}), { refetchInterval: wait("schedulesRefetch") });
  const rows = q.data?.schedules ?? [];
  const items = comingUp(rows, now);
  // The soonest run that was still ahead when Core answered (fixed per answer, so the timer
  // survives the row dropping off at its time). Core moves it when it fires, without an event:
  // ask again just after.
  const due = comingUp(rows, q.dataUpdatedAt, 1)[0]?.at;
  useEffect(() => {
    if (due === undefined) return;
    const delay = Math.max(0, due - Date.now()) + wait("scheduleSettle");
    if (delay > MAX_DELAY) return;
    const t = setTimeout(() => { void client.invalidateQueries({ queryKey: qk.schedules() }); }, delay);
    return () => { clearTimeout(t); };
  }, [due, client]);
  const status: Known = q.data !== undefined ? "success" : q.isError ? "error" : "pending";
  return {
    items,
    status,
    updatedAt: q.data !== undefined ? q.dataUpdatedAt : undefined,
    retry: () => { void q.refetch(); },
  };
}

/**
 * Setup objectives still open (`onboarding.get`); null once done or unknown. Once Core has said
 * setup is done it isn't asked again: `onboarding.get` re-checks sign-ins on every call (PLAN S02,
 * Core gaps). Whatever restarts setup refreshes this key itself.
 */
export function useSetupLeft(): number | null {
  const client = useQueryClient();
  const done = client.getQueryData<OnboardingState>(qk.onboarding())?.done === true;
  const q = useCoreQuery(qk.onboarding(), (link) => link.call("onboarding.get", {}), { enabled: !done });
  return setupLeft(q.data);
}

/** What needs you now: live approvals and open questions, dropping an approval the moment it runs out. */
export function useNeedsYouItems(): NeedsItem[] {
  const approvals = useAppData((d) => d.approvals);
  const questions = useAppData((d) => d.questions);
  const sessionBots = useAppData((d) => d.sessionBots);
  const now = sharedMinuteClock().now();
  const items = needsYouItems(approvals, questions, now, sessionBots);
  const expiry = nextExpiry(items, now);
  useWakeAt(expiry === undefined ? undefined : expiry + 1);
  return items;
}
