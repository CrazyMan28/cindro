/** One Core read as a query, fetched while connected (S02 Home, S03 Team). */
import { type Query, useQuery } from "@tanstack/react-query";
import type { CoreLink } from "../protocol/link/CoreLink";
import { useConnection, useServices } from "./services";

export interface CoreQueryOpts<T = unknown> {
  /**
   * Re-read every so often while shown (for lists Core sends no event about). A function decides
   * from the query itself, so a read can stop once its answer is final (P09: Set up calling).
   */
  refetchInterval?: number | ((query: Query<T>) => number | false);
  /** False holds the read back (S04: until the chat knows its session). */
  when?: boolean;
  /**
   * False keeps a failed read failed when another view of it mounts (P09: a read Core holds for an
   * OK is never asked again just because a fold opened); its Read again asks.
   */
  retryOnMount?: boolean;
}

export function useCoreQuery<T>(key: readonly unknown[], fetch: (link: CoreLink) => Promise<T>, { when = true, ...opts }: CoreQueryOpts<T> = {}) {
  const { link } = useServices();
  const { state } = useConnection();
  return useQuery({
    queryKey: key,
    queryFn: () => {
      if (!link) throw new Error("no link");
      return fetch(link);
    },
    enabled: when && !!link && state === "connected",
    ...opts,
  });
}
