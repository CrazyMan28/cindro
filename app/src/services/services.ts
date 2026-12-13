/**
 * The app's services (ARCHITECTURE 5.1, PLAN F09): one link, the event store, the connection
 * store and the query client. On every connect it re-seeds the stores from Core (bots, jobs,
 * what needs you), so a reconnect never shows stale counts. Components reach all of this only
 * through the hooks below, never through the link itself.
 */
import type { QueryClient } from "@tanstack/react-query";
import { createContext, useContext } from "react";
import { createStore, type StoreApi } from "zustand/vanilla";
import { useStore } from "zustand";
import { shell } from "../copy/strings";
import { ms } from "../design/motion";
import type { CoreLink } from "../protocol/link/CoreLink";
import { createQueryClient } from "../query/client";
import { persistQueryCache, type PersistStore, restoreQueryCache } from "../query/persist";
import { createConnectionStore, type ConnectionState } from "../store/connection";
import { type AppState, type AppStore, createAppStore } from "../store/ingest";

/** What the stores are seeded from on every connect. */
export const SEED_CALLS = [
  ["bots.list", {}],
  ["jobs.list", {}],
  ["approval.pending", {}],
  ["question.list", {}],
] as const;

export interface Toast {
  id: number;
  text: string;
}

interface ToastStore {
  toasts: Toast[];
  show(text: string): void;
  dismiss(id: number): void;
}

export interface Services {
  link: CoreLink | null;
  app: StoreApi<AppStore>;
  connection: StoreApi<ConnectionState> | null;
  query: QueryClient;
  toasts: StoreApi<ToastStore>;
  /** Stops saving the Query cache (tests; the app keeps its services for its whole life). */
  dispose(): void;
}

/** Toasts stay as long as an Undo would (BRIEF §4). */
const TOAST_MS = ms("undoHold");

function createToasts(): StoreApi<ToastStore> {
  let next = 1;
  const store = createStore<ToastStore>()((set, get) => ({
    toasts: [],
    show(text) {
      const id = next++;
      set({ toasts: [...get().toasts, { id, text }] });
      setTimeout(() => { get().dismiss(id); }, TOAST_MS);
    },
    dismiss(id) {
      set({ toasts: get().toasts.filter((t) => t.id !== id) });
    },
  }));
  return store;
}

/** The Query cache is restored from `persist` at once and saved to it from then on. */
export function createServices(link: CoreLink | null, opts: { persist?: PersistStore | null } = {}): Services {
  const query = createQueryClient();
  const stopPersist = opts.persist ? (restoreQueryCache(query, opts.persist), persistQueryCache(query, opts.persist)) : () => undefined;
  return {
    link,
    app: createAppStore(),
    connection: link ? createConnectionStore(link) : null,
    query,
    toasts: createToasts(),
    dispose: stopPersist,
  };
}

export async function seed(link: CoreLink, app: StoreApi<AppStore>): Promise<void> {
  await Promise.all(
    SEED_CALLS.map(async ([method, params]) => {
      try {
        const result = await link.callRaw(method, { ...params });
        app.getState().applyResult(method, params, result);
      } catch {
        // A missing or refused list leaves its slice as it was; the next connect tries again.
      }
    }),
  );
}

export const ServicesContext = createContext<Services | null>(null);

export function useServices(): Services {
  const s = useContext(ServicesContext);
  if (!s) throw new Error("useServices outside AppProvider");
  return s;
}

/** A slice of the event store. */
export function useAppData<T>(select: (d: AppState) => T): T {
  return useStore(useServices().app, (s) => select(s.data));
}

const NO_LINK: Pick<ConnectionState, "state" | "nextRetryAt" | "waiting"> = { state: "idle", nextRetryAt: undefined, waiting: 0 };
const noLinkStore = createStore(() => NO_LINK);

/** The link's state for the pill; `none` when this build has no link at all. */
export function useConnection(): { state: ConnectionState["state"] | "none"; nextRetryAt: number | undefined; waiting: number } {
  const { connection } = useServices();
  const state = useStore(connection ?? noLinkStore, (s) => s.state);
  const nextRetryAt = useStore(connection ?? noLinkStore, (s) => s.nextRetryAt);
  const waiting = useStore(connection ?? noLinkStore, (s) => s.waiting);
  return { state: connection ? state : "none", nextRetryAt, waiting };
}

/** Try to reconnect now. */
export function useRetry(): () => void {
  const { link } = useServices();
  return () => { void link?.retryNow().catch(() => undefined); };
}

/** STOP everything (FEATURES X.stop): Core's emergency stop, then a toast either way. */
export function useStopEverything(): () => Promise<void> {
  const { link, toasts } = useServices();
  return async () => {
    try {
      if (!link) throw new Error("no link");
      await link.callRaw("emergency.stop", {});
      toasts.getState().show(shell.stopped);
    } catch {
      toasts.getState().show(shell.stopFailed);
    }
  };
}

export function useToasts(): { toasts: Toast[]; show(text: string): void; dismiss(id: number): void } {
  const { toasts } = useServices();
  return useStore(toasts);
}
