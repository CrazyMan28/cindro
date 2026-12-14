/**
 * The connection slice (ARCHITECTURE 4.4, FEATURES C.offline-outbox): the link's state and retry
 * countdown, what is waiting to send, and how many new events came back on the last resume
 * ("Caught up · N new"). One store per link; dispose() stops listening.
 */
import { createStore, type StoreApi } from "zustand/vanilla";
import type { CoreLink, LinkState, OutboxItem } from "../protocol/link/CoreLink";

export interface ConnectionState {
  state: LinkState;
  /** Why a device link is blocked (`fp_mismatch`, `revoked`, …): the pill opens Connect with it. */
  blockedReason: string | undefined;
  attempt: number;
  nextRetryAt: number | undefined;
  outbox: readonly OutboxItem[];
  /** Items not yet sent and not failed. */
  waiting: number;
  /** Items Core refused for good: their bubbles offer Retry and Delete. */
  failed: number;
  /** New events the resume since the last connect brought back. */
  replayedCount: number;
  /**
   * Set when the resume right after a connect brought back new events, for the toast. A
   * resubscribe while connected (a chat switch) carries no count and never sets it.
   */
  caughtUp?: { count: number; at: number } | undefined;
  dispose(): void;
}

const counts = (items: readonly OutboxItem[]) => {
  const failed = items.filter((i) => i.failed).length;
  return { outbox: items, failed, waiting: items.length - failed };
};

export function createConnectionStore(link: CoreLink): StoreApi<ConnectionState> {
  const offs: (() => void)[] = [];
  const store = createStore<ConnectionState>()(() => ({
    state: link.state,
    blockedReason: link.blockedReason,
    attempt: link.attempt,
    nextRetryAt: link.nextRetryAt,
    ...counts(link.outbox()),
    replayedCount: 0,
    caughtUp: undefined,
    dispose: () => {
      for (const off of offs.splice(0)) off();
    },
  }));
  offs.push(
    link.onState((state) => {
      const reset = state === "connected" ? { replayedCount: 0, caughtUp: undefined } : {};
      store.setState({ state, blockedReason: link.blockedReason, attempt: link.attempt, nextRetryAt: link.nextRetryAt, ...reset });
    }),
    link.onOutbox((items) => { store.setState(counts(items)); }),
    link.onEvent((e) => {
      if (e.event !== "session.replayed") return;
      const n = (e.data as { count?: unknown } | null)?.count;
      if (typeof n !== "number" || n <= 0) return;
      const replayedCount = store.getState().replayedCount + n;
      store.setState({ replayedCount, caughtUp: { count: replayedCount, at: Date.now() } });
    }),
  );
  return store;
}
