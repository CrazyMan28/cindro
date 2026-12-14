/** One Core read as a query, fetched while connected (S02 Home, S03 Team). */
import { useQuery } from "@tanstack/react-query";
import type { CoreLink } from "../protocol/link/CoreLink";
import { useConnection, useServices } from "./services";

export interface CoreQueryOpts {
  /** Re-read every so often while shown (for lists Core sends no event about). */
  refetchInterval?: number;
  /** False holds the read back (S04: until the chat knows its session). */
  when?: boolean;
  /** How long an answer stays fresh (S11: a finished setup is asked about again only on its event). */
  staleTime?: number | ((query: { state: { data: unknown } }) => number);
}

export function useCoreQuery<T>(key: readonly unknown[], fetch: (link: CoreLink) => Promise<T>, { when = true, ...opts }: CoreQueryOpts = {}) {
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
