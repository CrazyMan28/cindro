/** One Core read as a query, fetched while connected (S02 Home, S03 Team). */
import { useQuery } from "@tanstack/react-query";
import type { CoreLink } from "../protocol/link/CoreLink";
import { useConnection, useServices } from "./services";

export interface CoreQueryOpts {
  /** Re-read every so often while shown (for lists Core sends no event about). */
  refetchInterval?: number | false;
  /** False holds the read back (S04: until the chat knows its session). */
  when?: boolean;
  /** 0 with `refetchOnMount: "always"`: read again on every open (P05: whether a machine is online). */
  staleTime?: number;
  refetchOnMount?: boolean | "always";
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
