/**
 * F09 (from F08): the Query cache persister. The cache is saved and restored on the next start,
 * so an offline app shows "From N min ago" views; the vault, secrets, sign-ins and the Activity
 * record are never written.
 */
import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { fromAgo, memoryPersistStore, persistQueryCache, PERSIST_MAX_AGE_MS, restoreQueryCache, shouldPersist } from "./persist";

const client = () => new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });

describe("shouldPersist", () => {
  it("keeps ordinary lists and drops anything secret or private", () => {
    expect(shouldPersist(["bots"])).toBe(true);
    expect(shouldPersist(["phone", "settings"])).toBe(true);
    for (const k of [["vault"], ["secrets", "x"], ["auth"], ["activity"], ["vault", "items"]]) expect(shouldPersist(k)).toBe(false);
  });
});

describe("persist and restore", () => {
  it("saves successful queries (throttled) and restores them with their age", () => {
    vi.useFakeTimers();
    try {
      const store = memoryPersistStore();
      const a = client();
      const stop = persistQueryCache(a, store, { throttleMs: 1000, now: () => 1_000 });
      a.setQueryData(["bots"], [{ id: "exec" }], { updatedAt: 500 });
      a.setQueryData(["vault"], { key: "sk-secret" });
      a.setQueryData(["auth"], { signedIn: true });
      expect(store.load()).toBeNull();
      vi.advanceTimersByTime(1000);
      const saved = store.load();
      expect(saved).not.toBeNull();
      expect(saved).not.toContain("sk-secret");
      expect(saved).not.toContain("signedIn");
      stop();

      const b = client();
      const r = restoreQueryCache(b, store, { now: () => 61_000 });
      expect(r.restored).toBe(1);
      expect(b.getQueryData(["bots"])).toEqual([{ id: "exec" }]);
      expect(b.getQueryState(["bots"])?.dataUpdatedAt).toBe(500);
      expect(b.getQueryData(["vault"])).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("ignores a save that is too old, from another version, or unreadable", () => {
    const old = memoryPersistStore(JSON.stringify({ v: 1, savedAt: 0, state: { queries: [], mutations: [] } }));
    expect(restoreQueryCache(client(), old, { now: () => PERSIST_MAX_AGE_MS + 1 }).restored).toBe(0);
    expect(old.load()).toBeNull();
    const other = memoryPersistStore(JSON.stringify({ v: 999, savedAt: 0, state: { queries: [], mutations: [] } }));
    expect(restoreQueryCache(client(), other, { now: () => 1 }).restored).toBe(0);
    const junk = memoryPersistStore("{not json");
    expect(restoreQueryCache(client(), junk, { now: () => 1 }).restored).toBe(0);
    expect(junk.load()).toBeNull();
  });

  it("never restores a secret even if a bad save holds one", () => {
    const a = client();
    a.setQueryData(["vault"], { key: "sk-secret" });
    a.setQueryData(["bots"], []);
    const raw = JSON.stringify({ v: 1, savedAt: 0, state: { queries: a.getQueryCache().getAll().map((q) => ({ queryKey: q.queryKey, queryHash: q.queryHash, state: q.state })), mutations: [] } });
    const b = client();
    expect(restoreQueryCache(b, memoryPersistStore(raw), { now: () => 1 }).restored).toBe(1);
    expect(b.getQueryData(["vault"])).toBeUndefined();
  });
});

describe("fromAgo", () => {
  it("says how old a restored view is", () => {
    expect(fromAgo(0, 30_000)).toBe("From just now");
    expect(fromAgo(0, 60_000)).toBe("From 1 min ago");
    expect(fromAgo(0, 12 * 60_000 + 5)).toBe("From 12 min ago");
    expect(fromAgo(0, 3 * 3_600_000)).toBe("From 3 h ago");
    expect(fromAgo(0, 2 * 86_400_000)).toBe("From 2 days ago");
  });
});
