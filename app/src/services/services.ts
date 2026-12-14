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
import { attachInvalidation } from "../query/invalidation";
import { qk } from "../query/keys";
import { persistQueryCache, type PersistStore, restoreQueryCache } from "../query/persist";
import { createConnectionStore, type ConnectionState } from "../store/connection";
import { type AppState, type AppStore, createAppStore } from "../store/ingest";
import { fillHoles } from "./holes";

/**
 * What the stores are seeded from on every connect. The four list results (F08 Outcome,
 * ARCHITECTURE 5.1) replace what they cover, because Core drops some records without an event;
 * bots.list maps standing sessions to their bots.
 */
export const SEED_CALLS = [
  ["bots.list", {}],
  ["jobs.list", {}],
  ["approval.pending", {}],
  ["question.list", {}],
  ["phone.calls.list", {}],
] as const;

/** A toast's one action: Undo for a reversible change (BRIEF §4), or a failure's Try again. */
export interface ToastAction {
  label: string;
  run: () => void;
}

export interface Toast {
  id: number;
  text: string;
  action?: ToastAction;
}

export interface ToastOpts {
  /**
   * Runs when the toast goes away on its own (its time ran out), never after its action. An Undo
   * toast commits its change here, so the change lands whatever screen is open by then.
   */
  onExpire?: () => void;
}

interface ToastStore {
  toasts: Toast[];
  show(text: string, action?: ToastAction, opts?: ToastOpts): void;
  /** Runs a toast's action once, if the toast is still up (not after it ran out). */
  act(id: number): void;
  dismiss(id: number): void;
  /** Pauses a toast's clock while the pointer or focus is on it (WCAG 2.2.1), and restarts it. */
  hold(id: number): void;
  release(id: number): void;
}

export interface Services {
  link: CoreLink | null;
  app: StoreApi<AppStore>;
  connection: StoreApi<ConnectionState> | null;
  query: QueryClient;
  toasts: StoreApi<ToastStore>;
  /** Whether the stores hold what Core said on this connection (X9: no claims before that). */
  seeded: StoreApi<{ seeded: boolean }>;
  /** Starts saving the Query cache; returns the stop. AppProvider runs it in an effect. */
  start(): () => void;
  /**
   * Feeds the stores from the link (events, query invalidation) and re-seeds them once per
   * connect; connects the link if it is idle. Returns the stop. AppProvider runs it in an effect.
   */
  follow(): () => void;
  /** Stops whatever `start` started (tests and the provider's cleanup). */
  dispose(): void;
}

/** Toasts stay as long as an Undo would (BRIEF §4). */
const TOAST_MS = ms("undoHold");

function createToasts(): StoreApi<ToastStore> {
  let next = 1;
  /** Each toast's clock: its timer while running, the time left while held. */
  const clocks = new Map<number, { timer: ReturnType<typeof setTimeout> | undefined; left: number; since: number; onExpire?: () => void }>();
  const run = (id: number, left: number) => {
    const c = clocks.get(id);
    if (!c) return;
    c.since = Date.now();
    c.left = left;
    c.timer = setTimeout(() => {
      clocks.delete(id);
      store.getState().dismiss(id);
      c.onExpire?.();
    }, left);
  };
  const store = createStore<ToastStore>()((set, get) => ({
    toasts: [],
    show(text, action, opts) {
      const id = next++;
      set({ toasts: [...get().toasts, action ? { id, text, action } : { id, text }] });
      clocks.set(id, { timer: undefined, left: TOAST_MS, since: 0, ...(opts?.onExpire ? { onExpire: opts.onExpire } : {}) });
      run(id, TOAST_MS);
    },
    act(id) {
      const t = get().toasts.find((x) => x.id === id);
      if (!t) return;
      get().dismiss(id);
      t.action?.run();
    },
    dismiss(id) {
      const c = clocks.get(id);
      if (c) clearTimeout(c.timer);
      clocks.delete(id);
      set({ toasts: get().toasts.filter((t) => t.id !== id) });
    },
    hold(id) {
      const c = clocks.get(id);
      if (!c || c.timer === undefined) return;
      clearTimeout(c.timer);
      c.timer = undefined;
      c.left = Math.max(0, c.left - (Date.now() - c.since));
    },
    release(id) {
      const c = clocks.get(id);
      if (c?.timer === undefined && c) run(id, c.left);
    },
  }));
  return store;
}

/** A finished setup is final until Core says otherwise (`onboarding.changed`). */
const setupFinished = (key: readonly unknown[], data: unknown): boolean => {
  if (key[0] !== "onboarding" || typeof data !== "object" || data === null) return false;
  const st = data as { done?: unknown; phase?: unknown };
  return st.done === true || st.phase === "completed";
};

/**
 * The Query cache is restored from `persist` at once (into this client only, so making services
 * twice, as StrictMode does, leaks nothing); saving starts only with `start()`.
 */
export function createServices(link: CoreLink | null, opts: { persist?: PersistStore | null } = {}): Services {
  const query = createQueryClient();
  const persist = opts.persist ?? null;
  if (persist) restoreQueryCache(query, persist, { settled: setupFinished });
  const running = new Set<() => void>();
  const app = createAppStore();
  // Seeding for the link's current connection; kept across a re-run of `follow` (StrictMode).
  let seeding = false;
  // Bumped on every drop, so a seed that lands after its connection is gone counts for nothing.
  let generation = 0;
  const seeded = createStore(() => ({ seeded: false }));
  return {
    link,
    app,
    connection: link ? createConnectionStore(link) : null,
    query,
    toasts: createToasts(),
    seeded,
    follow() {
      if (!link) return () => undefined;
      const seedOnce = () => {
        if (seeding) return;
        seeding = true;
        const gen = generation;
        void seed(link, app, query).then(() => {
          if (gen === generation) seeded.setState({ seeded: true });
        });
      };
      const offs = [
        app.getState().attach(link),
        attachInvalidation(link, query, { settled: setupFinished }),
        fillHoles(link, app),
        link.onState((st) => {
          if (st === "connected") {
            seedOnce();
            return;
          }
          if (seeding) generation++;
          seeding = false;
          seeded.setState({ seeded: false });
        }),
      ];
      if (link.state === "connected") seedOnce();
      else if (link.state !== "connecting") void link.connect().catch(() => undefined);
      return () => { for (const off of offs) off(); };
    },
    start() {
      if (!persist) return () => undefined;
      const stop = persistQueryCache(query, persist);
      running.add(stop);
      return () => {
        if (running.delete(stop)) stop();
      };
    },
    dispose() {
      for (const stop of [...running]) stop();
      running.clear();
    },
  };
}

/** Seeds the stores; `bots.list` also starts Team's bots query, so a connect reads it once. */
export async function seed(link: CoreLink, app: StoreApi<AppStore>, query?: QueryClient): Promise<void> {
  const read = async (method: string, params: Record<string, unknown>) => {
    try {
      const result = await link.callRaw(method, { ...params });
      app.getState().applyResult(method, params, result);
      if (query && method === "bots.list" && typeof result === "object" && result !== null && Array.isArray((result as { bots?: unknown }).bots)) {
        query.setQueryData(qk.bots(), result);
      }
    } catch {
      // A missing or refused read leaves its slice as it was; the next connect tries again.
    }
  };
  // A held security change may have ended while the link was down (S12 review B2): Core's
  // approval.status says how, with its receipt. A phone may not ask (DeviceServer); it settles from
  // settings.get, which a reconnect reads again anyway.
  const held = link.role === "phone" ? [] : Object.values(app.getState().data.security).filter((w) => w.state === "awaiting");
  await Promise.all([
    ...SEED_CALLS.map(([method, params]) => read(method, params)),
    ...held.map((w) => read("approval.status", { approval_id: w.approval_id })),
  ]);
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

const NO_LINK: Pick<ConnectionState, "state" | "nextRetryAt" | "waiting" | "blockedReason"> = { state: "idle", nextRetryAt: undefined, waiting: 0, blockedReason: undefined };
const noLinkStore = createStore(() => NO_LINK);

/** The link's state for the pill; `none` when this build has no link at all. */
export function useConnection(): {
  state: ConnectionState["state"] | "none";
  nextRetryAt: number | undefined;
  waiting: number;
  blockedReason: string | undefined;
} {
  const { connection } = useServices();
  const state = useStore(connection ?? noLinkStore, (s) => s.state);
  const nextRetryAt = useStore(connection ?? noLinkStore, (s) => s.nextRetryAt);
  const waiting = useStore(connection ?? noLinkStore, (s) => s.waiting);
  const blockedReason = useStore(connection ?? noLinkStore, (s) => s.blockedReason);
  return { state: connection ? state : "none", nextRetryAt, waiting, blockedReason };
}

/**
 * What a page may say (X9, no sample data): `none` (this build has no link), `offline` (the link
 * is down or refused), `loading` (connecting, or connected but not yet seeded) or `ready`.
 */
export type Readiness = "none" | "offline" | "loading" | "ready";

export function useReadiness(): Readiness {
  const { state } = useConnection();
  const seeded = useStore(useServices().seeded, (s) => s.seeded);
  if (state === "none") return "none";
  if (state === "offline" || state === "no_token" || state === "blocked") return "offline";
  return state === "connected" && seeded ? "ready" : "loading";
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

export function useToasts(): Pick<ToastStore, "toasts" | "show" | "act" | "dismiss" | "hold" | "release"> {
  const { toasts } = useServices();
  return useStore(toasts);
}
