/**
 * Home's data (S02): the routines for Coming up, the setup objectives, what needs you (live to
 * the moment an approval runs out) and a minute clock for the countdowns.
 *
 * Coming up is `schedule.list` alone: for a person it already holds every `checkin.list` row
 * (Core's briefing, recap and prep too). Core sends no event when a routine is added, changed or
 * fires (PLAN S02, Core gaps), so it is refetched once its soonest run has passed and every few
 * minutes. Queries sit under `proactive` and `onboarding`, so `proactive.changed` (sent for Core's
 * chief-of-staff items) and `onboarding.changed` refetch them too, and they are saved for offline.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useReducer, useRef, useState, useSyncExternalStore } from "react";
import { ms, wait } from "../design/motion";
import type { HomeSummary, OnboardingState } from "../protocol/contractA/methods/home";
import { qk } from "../query/keys";
import {
  comingUp,
  type NeedsItem,
  needsYouItems,
  nextExpiry,
  problemItems,
  reviewItems,
  setupLeft,
  setupProgress,
  type Shown,
  type Upcoming,
  withHandled,
} from "../screens/home/model";
import { EXEC_BOT, selectActivity } from "../store/selectors/activity";
import { MINUTE_MS, sharedMinuteClock } from "../store/clock";
import { useCoreQuery } from "./coreQuery";
import { useAppData } from "./services";

/** The longest delay setTimeout keeps (about 24.8 days); later times wait for the next refetch. */
const MAX_DELAY = 2 ** 31 - 1;

const subscribeMinute = (changed: () => void) => sharedMinuteClock().subscribe(changed);
const subscribeNever = () => () => undefined;

/**
 * Now, re-rendering once a minute on the minute (no animation frames). `active` false holds it
 * (S03: a bot row with no "said N min ago" doesn't tick).
 */
export function useMinuteNow(active = true): number {
  const minute = useSyncExternalStore(active ? subscribeMinute : subscribeNever, () => Math.floor(sharedMinuteClock().now() / MINUTE_MS), () => 0);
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

function useOnboarding() {
  const client = useQueryClient();
  const done = client.getQueryData<OnboardingState>(qk.onboarding())?.done === true;
  return useCoreQuery(qk.onboarding(), (link) => link.call("onboarding.get", {}), { when: !done });
}

/**
 * Setup objectives still open (`onboarding.get`); null once done or unknown. Once Core has said
 * setup is done it isn't asked again: `onboarding.get` re-checks sign-ins on every call (PLAN S02,
 * Core gaps). Whatever restarts setup refreshes this key itself.
 */
export function useSetupLeft(): { left: number; done: number; total: number } | null {
  const q = useOnboarding();
  const left = setupLeft(q.data);
  const progress = setupProgress(q.data);
  return left === null || progress === null ? null : { left, ...progress };
}

/**
 * Home's summary (`home.summary`): the executive's and the team's faces, the latest briefing and
 * the suggestions waiting for review. Core sends no event when a suggestion is made (PLAN S02,
 * Core gaps), so it is also refetched every few minutes.
 */
export function useHomeSummary(): HomeSummary | undefined {
  return useCoreQuery(qk.homeSummary(), (link) => link.call("home.summary", {}), { refetchInterval: wait("schedulesRefetch") }).data;
}

export interface BotLook {
  name: string;
  body?: string;
  color?: string;
  state?: string;
}

/** Each bot's name and face by id, from Home's summary (the executive is Core's `exec`). */
export function useBotLooks(): Readonly<Record<string, BotLook>> {
  const summary = useHomeSummary();
  const looks: Record<string, BotLook> = {};
  const look = (name: string, face: { body?: string | undefined; colour?: string | undefined; state?: string | undefined } | undefined): BotLook => {
    const l: BotLook = { name };
    if (face?.body) l.body = face.body;
    if (face?.colour) l.color = face.colour;
    if (face?.state) l.state = face.state;
    return l;
  };
  for (const b of summary?.team ?? []) looks[b.id] = look(b.name ?? b.id, b.face);
  if (summary?.executive?.name) looks[EXEC_BOT] = look(summary.executive.name, summary.executive.face);
  return looks;
}

/** Broken sign-ins (`auth.health`, refreshed on Core's `auth.health` event). Never saved offline. */
function useProblems(): NeedsItem[] {
  return problemItems(useCoreQuery(qk.health(), (link) => link.call("auth.health", {})).data);
}

/**
 * What needs you now (BRIEF §3): live approvals and open questions (oldest first), then broken
 * sign-ins and suggestions waiting for review. An approval drops out the moment it runs out.
 */
export function useNeedsYouItems(): NeedsItem[] {
  const approvals = useAppData((d) => d.approvals);
  const questions = useAppData((d) => d.questions);
  const sessionBots = useAppData((d) => d.sessionBots);
  const problems = useProblems();
  const reviews = reviewItems(useHomeSummary()?.proposals ?? []);
  const now = sharedMinuteClock().now();
  const asks = needsYouItems(approvals, questions, now, sessionBots);
  const expiry = nextExpiry(asks, now);
  useWakeAt(expiry === undefined ? undefined : expiry + 1);
  return [...asks, ...problems, ...reviews];
}

/**
 * What a bot is doing, in a few words (its activity line without the running seconds, which a
 * minute clock can't keep): empty when it's idle.
 */
export function useActivityText(botId: string, now: number): string {
  return useAppData((d) => selectActivity(d, botId, now).text);
}

const itemKey = (it: NeedsItem) => `${it.kind}:${it.id}`;

/**
 * Needs you's rows with the handled ones settling out (MOTION §3.8): an ask resolved anywhere
 * stays a moment as "Handled" (the handledHold token), then leaves.
 */
export function useWithHandled(items: NeedsItem[]): Shown[] {
  const key = items.map(itemKey).join("\n");
  const [state, setState] = useState<{ key: string; shown: Shown[] }>(() => ({ key, shown: items.map((item) => ({ item })) }));
  // A change in what waits settles on the clock of when it was heard, after the render.
  const latest = useRef(items);
  useEffect(() => { latest.current = items; });
  useEffect(() => {
    setState((st) => (st.key === key ? st : { key, shown: withHandled(st.shown, latest.current, Date.now(), ms("handledHold")) }));
  }, [key]);
  const shown = state.shown;
  const until = shown.reduce((m, x) => (x.handledUntil !== undefined ? Math.min(m, x.handledUntil) : m), Number.POSITIVE_INFINITY);
  useEffect(() => {
    if (!Number.isFinite(until)) return;
    const t = setTimeout(() => {
      setState((st) => ({ key: st.key, shown: st.shown.filter((x) => x.handledUntil === undefined || x.handledUntil > Date.now()) }));
    }, Math.max(0, until - Date.now()));
    return () => { clearTimeout(t); };
  }, [until]);
  // Live rows show Core's latest words; handled rows keep their last.
  const byKey = new Map(items.map((it) => [itemKey(it), it]));
  return shown.map((x) => (x.handledUntil === undefined ? { item: byKey.get(itemKey(x.item)) ?? x.item } : x));
}

const FOLD_KEY = "cindro.side.folded";
const readFolded = () => {
  try { return localStorage.getItem(FOLD_KEY) === "1"; } catch { return false; }
};

/** Whether the side column is full width (not folded to its face strip); remembered on this device. */
export function useSideOpen(): [boolean, () => void] {
  const [open, setOpen] = useState(() => !readFolded());
  const toggle = useCallback(() => {
    setOpen((o) => {
      try { localStorage.setItem(FOLD_KEY, o ? "1" : "0"); } catch { /* storage refused: not remembered */ }
      return !o;
    });
  }, []);
  return [open, toggle];
}
