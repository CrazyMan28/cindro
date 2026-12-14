/** One Core read as a query, fetched while connected (S02 Home, S03 Team). */
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { CoreLink } from "../protocol/link/CoreLink";
import { useConnection, useServices } from "./services";

export interface CoreQueryOpts {
  /** Re-read every so often while shown (for lists Core sends no event about). */
  refetchInterval?: number;
  /** False holds the read back (S04: until the chat knows its session). */
  when?: boolean;
  /** How long an answer counts as fresh (default: until an event says otherwise). S10: 0 for searches. */
  staleTime?: number;
  /** How long an unwatched answer is kept. */
  gcTime?: number;
  /** Show the last key's answer while a new key loads (S10: the last search answer). */
  keepPrevious?: boolean;
}

export function useCoreQuery<T>(key: readonly unknown[], fetch: (link: CoreLink) => Promise<T>, { when = true, keepPrevious = false, ...opts }: CoreQueryOpts = {}) {
  const { link } = useServices();
  const { state } = useConnection();
  return useQuery({
    queryKey: key,
    queryFn: () => {
      if (!link) throw new Error("no link");
      return fetch(link);
    },
    enabled: when && !!link && state === "connected",
    ...(keepPrevious ? { placeholderData: keepPreviousData } : {}),
    ...opts,
  });
}
