/** One Core read as a query, fetched while connected (S02 Home, S03 Team). */
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { CoreLink } from "../protocol/link/CoreLink";
import { useConnection, useServices } from "./services";

/** Extra say over when it fetches: polling where Core sends no event, or off once nothing can change. */
export interface CoreQueryOpts<T = unknown> {
  /** Refetch this often (ms) while connected; for data Core changes without an event. False: not now (P05: while a change is on its way). A function decides from the last answer (P06). */
  refetchInterval?: number | false | ((data: T | undefined) => number | false);
  /** False holds the read back, still showing what it has (S04: until the chat knows its session; S02: once onboarding is done). */
  when?: boolean;
  /** "always": read again on every mount (S08: the phone gets no event for some lists; S09 reviews and S12: Core sends no event when settings change; P05: whether a machine is online). */
  refetchOnMount?: boolean | "always";
  /** How long an answer counts as fresh (default: until an event says otherwise). S10: 0 for searches; S11: a finished setup is asked about again only on its event; P05: 0 with `refetchOnMount: "always"`. */
  staleTime?: number | ((query: { state: { data: unknown } }) => number);
  /** How long an unwatched answer is kept. */
  gcTime?: number;
  /** Show the last key's answer while a new key loads (S10: the last search answer). */
  keepPrevious?: boolean;
}

export function useCoreQuery<T>(key: readonly unknown[], fetch: (link: CoreLink) => Promise<T>, { when = true, keepPrevious = false, ...opts }: CoreQueryOpts<NoInfer<T>> = {}) {
  const { link } = useServices();
  const { state } = useConnection();
  const live = !!link && state === "connected";
  const { refetchInterval } = opts;
  return useQuery<T, Error, T>({
    queryKey: key,
    queryFn: () => {
      if (!link) throw new Error("no link");
      return fetch(link);
    },
    enabled: when && live,
    // Only while connected: no re-reads while disconnected.
    refetchInterval: !live || refetchInterval === undefined ? false : typeof refetchInterval === "function" ? (q) => refetchInterval(q.state.data) : refetchInterval,
    ...(opts.refetchOnMount !== undefined ? { refetchOnMount: opts.refetchOnMount } : {}),
    ...(opts.staleTime !== undefined ? { staleTime: opts.staleTime } : {}),
    ...(opts.gcTime !== undefined ? { gcTime: opts.gcTime } : {}),
    ...(keepPrevious ? { placeholderData: keepPreviousData } : {}),
  });
}
