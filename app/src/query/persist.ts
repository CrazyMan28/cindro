/**
 * The Query cache persister (ARCHITECTURE 5.2, PLAN F09). The cache is saved (throttled) and
 * restored at the next start, so an offline app still shows its last views, marked "From N min
 * ago" from each query's own `dataUpdatedAt`. Secrets, the vault, sign-ins and the Activity
 * record are never written, and never restored even if a bad save holds them.
 */
import { dehydrate, hydrate, type DehydratedState, type QueryClient } from "@tanstack/react-query";
import { freshness } from "../copy/strings";

/** Bumped when the saved shape changes; an older save is dropped. */
const VERSION = 1;
export const PERSIST_MAX_AGE_MS = 7 * 24 * 3_600_000;
export const PERSIST_THROTTLE_MS = 1000;
/** Query key roots that never leave memory. */
export const NEVER_PERSIST: ReadonlySet<string> = new Set(["vault", "secrets", "auth", "activity"]);

export interface PersistStore {
  load(): string | null;
  save(raw: string): void;
  clear(): void;
}

interface Saved {
  v: number;
  savedAt: number;
  state: DehydratedState;
}

export function shouldPersist(key: readonly unknown[]): boolean {
  return !(typeof key[0] === "string" && NEVER_PERSIST.has(key[0]));
}

export function memoryPersistStore(initial: string | null = null): PersistStore {
  let raw = initial;
  return {
    load: () => raw,
    save: (r) => { raw = r; },
    clear: () => { raw = null; },
  };
}

/** The webview's own storage (in the Tauri app, the app's data folder). */
export function localPersistStore(name = "cindro.query"): PersistStore {
  return {
    load: () => localStorage.getItem(name),
    save: (r) => { localStorage.setItem(name, r); },
    clear: () => { localStorage.removeItem(name); },
  };
}

function parse(raw: string): Saved | undefined {
  try {
    const v = JSON.parse(raw) as Partial<Saved> | null;
    if (!v || typeof v !== "object" || typeof v.savedAt !== "number" || !v.state || !Array.isArray(v.state.queries)) return undefined;
    return v as Saved;
  } catch {
    return undefined;
  }
}

export function restoreQueryCache(client: QueryClient, store: PersistStore, opts: { now?: () => number } = {}): { restored: number } {
  const now = opts.now ?? Date.now;
  const raw = store.load();
  if (raw === null) return { restored: 0 };
  const saved = parse(raw);
  if (!saved || saved.v !== VERSION || now() - saved.savedAt > PERSIST_MAX_AGE_MS) {
    store.clear();
    return { restored: 0 };
  }
  const queries = saved.state.queries.filter((q) => shouldPersist(q.queryKey));
  hydrate(client, { queries, mutations: [] });
  return { restored: queries.length };
}

export function persistQueryCache(client: QueryClient, store: PersistStore, opts: { throttleMs?: number; now?: () => number } = {}): () => void {
  const throttleMs = opts.throttleMs ?? PERSIST_THROTTLE_MS;
  const now = opts.now ?? Date.now;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const write = () => {
    timer = undefined;
    const state = dehydrate(client, {
      shouldDehydrateQuery: (q) => q.state.status === "success" && shouldPersist(q.queryKey),
      shouldDehydrateMutation: () => false,
    });
    try {
      store.save(JSON.stringify({ v: VERSION, savedAt: now(), state } satisfies Saved));
    } catch {
      // A full or refused store keeps the last save; the app still works from memory.
    }
  };
  const off = client.getQueryCache().subscribe((e) => {
    if (e.type !== "updated" && e.type !== "added" && e.type !== "removed") return;
    timer ??= setTimeout(write, throttleMs);
  });
  return () => {
    off();
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
}

/** "From N min ago", for a view restored from the save while offline. */
export function fromAgo(updatedAt: number, now: number): string {
  const min = Math.floor((now - updatedAt) / 60_000);
  if (min < 1) return freshness.justNow;
  if (min < 60) return freshness.minutes(min);
  const h = Math.floor(min / 60);
  if (h < 24) return freshness.hours(h);
  return freshness.days(Math.floor(h / 24));
}
