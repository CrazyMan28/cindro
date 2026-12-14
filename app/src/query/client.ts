/**
 * The query client (ARCHITECTURE 5.2). Core's events drive freshness, so nothing polls, nothing
 * refetches on focus, and data stays fresh until an event or a reconnect invalidates it. The link
 * knows whether Core is reachable, not the browser: queries never pause on `navigator.onLine`.
 */
import { QueryClient } from "@tanstack/react-query";

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        networkMode: "always",
        refetchInterval: false,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
        staleTime: Infinity,
        retry: false,
      },
      mutations: { networkMode: "always" },
    },
  });
}
