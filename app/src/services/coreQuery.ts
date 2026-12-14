/** One Core read as a query, fetched while connected (S02 Home, S03 Team). */
import { useQuery } from "@tanstack/react-query";
import type { CoreLink } from "../protocol/link/CoreLink";
import { useConnection, useServices } from "./services";

export interface CoreQueryOpts<T = unknown> {
  /** Re-read every so often while shown (for lists Core sends no event about); a function decides from the last answer. */
  refetchInterval?: number | ((data: T | undefined) => number | false);
  /** False holds the read back (S04: until the chat knows its session). */
  when?: boolean;
}

export function useCoreQuery<T>(key: readonly unknown[], fetch: (link: CoreLink) => Promise<T>, { when = true, refetchInterval }: CoreQueryOpts<NoInfer<T>> = {}) {
  const { link } = useServices();
  const { state } = useConnection();
  return useQuery<T, Error, T>({
    queryKey: key,
    queryFn: () => {
      if (!link) throw new Error("no link");
      return fetch(link);
    },
    enabled: when && !!link && state === "connected",
    // Only while enabled: no re-reads while disconnected.
    refetchInterval: typeof refetchInterval === "function" ? (q) => refetchInterval(q.state.data) : (refetchInterval ?? false),
  });
}
