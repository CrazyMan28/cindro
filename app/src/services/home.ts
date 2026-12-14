/**
 * Home's data (S02): the routines, check-ins and briefings for Coming up, the setup objectives,
 * and a per-minute clock for the countdowns. Queries sit under `proactive` and `onboarding`, so
 * Core's `proactive.changed` and `onboarding.changed` refetch them, and they are saved for offline.
 */
import { useQuery } from "@tanstack/react-query";
import { useCallback, useSyncExternalStore } from "react";
import type { ScheduleRow } from "../protocol/contractA/methods/home";
import { qk } from "../query/keys";
import { comingUp, setupLeft, type Upcoming } from "../screens/home/model";
import { sharedClock } from "../store/clock";
import { useConnection, useServices } from "./services";

const MINUTE = 60_000;

/** Now, to the minute, re-rendering once a minute while `active`. */
export function useMinuteNow(active = true): number {
  const subscribe = useCallback((changed: () => void) => (active ? sharedClock().subscribe(changed) : () => undefined), [active]);
  const minute = useSyncExternalStore(subscribe, () => Math.floor(sharedClock().now() / MINUTE), () => 0);
  return Math.max(sharedClock().now(), minute * MINUTE);
}

/** One Core list query, fetched while connected. */
function useCoreQuery<T>(key: readonly string[], fetch: (link: NonNullable<ReturnType<typeof useServices>["link"]>) => Promise<T>) {
  const { link } = useServices();
  const { state } = useConnection();
  return useQuery({
    queryKey: key,
    queryFn: () => {
      if (!link) throw new Error("no link");
      return fetch(link);
    },
    enabled: !!link && state === "connected",
  });
}

export interface ComingUp {
  items: Upcoming[];
  /** When Core last said this (this app's clock), or undefined before it has. */
  updatedAt: number | undefined;
}

/** The next routines and check-ins, soonest first (`schedule.list` + `checkin.list`). */
export function useComingUp(now: number): ComingUp {
  const schedules = useCoreQuery(qk.schedules(), (link) => link.call("schedule.list", {}));
  const checkins = useCoreQuery(qk.checkins(), (link) => link.call("checkin.list", {}));
  const a: ScheduleRow[] = schedules.data?.schedules ?? [];
  const b: ScheduleRow[] = checkins.data?.checkins ?? [];
  const known = schedules.data !== undefined || checkins.data !== undefined;
  const updatedAt = known ? Math.max(schedules.dataUpdatedAt, checkins.dataUpdatedAt) : undefined;
  return { items: comingUp(a, b, now), updatedAt };
}

/** Setup objectives still open (`onboarding.get`); null once done or unknown. */
export function useSetupLeft(): number | null {
  const q = useCoreQuery(qk.onboarding(), (link) => link.call("onboarding.get", {}));
  return setupLeft(q.data);
}
