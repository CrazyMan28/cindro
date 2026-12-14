/**
 * F09 (from F08): the Query cache persister. The cache is saved and restored on the next start,
 * so an offline app shows "From N min ago" views; the vault, secrets, sign-ins and the Activity
 * record are never written.
 */
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { qk } from "./keys";
import { fromAgo, memoryPersistStore, NEVER_PERSIST, PERSIST_BUDGET_CHARS, PERSIST_ROOTS, persistQueryCache, PERSIST_MAX_AGE_MS, restoreQueryCache, shouldPersist, type PersistStore } from "./persist";

const client = () => new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });

describe("shouldPersist", () => {
  it("keeps ordinary lists and drops anything secret or private", () => {
    expect(shouldPersist(["bots"])).toBe(true);
    expect(shouldPersist(["phone", "settings"])).toBe(true);
    for (const k of [["vault"], ["secrets", "x"], ["auth"], ["activity"], ["vault", "items"]]) expect(shouldPersist(k)).toBe(false);
  });

  it("P05: a folder's sync, conflicts and removed files must be what Core says now (never yesterday's)", () => {
    expect(shouldPersist(qk.folders())).toBe(true);
    for (const k of [qk.folderSync("r"), qk.folderConflicts("r"), qk.folderRemoved("r"), qk.machines(), qk.vms("m")]) expect(shouldPersist(k), k.join("/")).toBe(false);
  });

  it("never saves what bots may use on a device or Sharing: a switch must show what Core says now (P04)", () => {
    expect(shouldPersist(["devices"])).toBe(true);
    expect(shouldPersist(["devices", "lend", "lap1"])).toBe(false);
    expect(shouldPersist(["devices", "sharing"])).toBe(false);
  });

  it("never saves a bot's file listings (paths of private files) — S08", () => {
    for (const k of [qk.workspaceRoots("forge"), qk.workspaceManifest("forge"), qk.mobileRoots(), qk.mobileEntries("r1", "notes")]) expect(shouldPersist(k)).toBe(false);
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

/** A key's root: every key function, with or without ids (P07's usage also takes hours), starts with its root. */
const rootOf = (name: keyof typeof qk): string => {
  const make = qk[name] as (...args: unknown[]) => readonly unknown[];
  return String(make("x")[0]);
};

describe("every query key root is decided (persist or never)", () => {
  it("each qk root is in exactly one of PERSIST_ROOTS and NEVER_PERSIST", () => {
    for (const name of Object.keys(qk) as (keyof typeof qk)[]) {
      const root = rootOf(name);
      expect(PERSIST_ROOTS.has(root) !== NEVER_PERSIST.has(root), `${name} → ${root}`).toBe(true);
    }
  });

  it("never saves a warmed bot panel (live tasks and state) or the live subagents (S03)", () => {
    expect(shouldPersist(qk.botPanel("forge"))).toBe(false);
    expect(shouldPersist(qk.agents())).toBe(false);
    expect(shouldPersist(qk.bots())).toBe(true);
  });

  it("is an allowlist: a root nobody listed is never written", () => {
    expect(shouldPersist(["somethingNew"])).toBe(false);
    expect(shouldPersist([])).toBe(false);
    expect(shouldPersist([42])).toBe(false);
  });

  it("names only real roots as never-persisted", () => {
    const roots = new Set((Object.keys(qk) as (keyof typeof qk)[]).map(rootOf));
    for (const r of NEVER_PERSIST) expect(roots.has(r), r).toBe(true);
  });
});

describe("a restored cache refreshes once Core is back", () => {
  it("restored queries are marked stale, so the first observer refetches them", async () => {
    const a = client();
    a.setQueryData(["bots"], [{ id: "exec" }]);
    const raw = JSON.stringify({ v: 1, savedAt: 0, state: { queries: a.getQueryCache().getAll().map((q) => ({ queryKey: q.queryKey, queryHash: q.queryHash, state: q.state })), mutations: [] } });
    const b = client();
    restoreQueryCache(b, memoryPersistStore(raw), { now: () => 1 });
    expect(b.getQueryData(["bots"])).toEqual([{ id: "exec" }]);
    const queryFn = vi.fn(() => Promise.resolve([{ id: "exec" }, { id: "forge" }]));
    const off = new QueryObserver(b, { queryKey: ["bots"], queryFn, staleTime: Infinity }).subscribe(() => undefined);
    await vi.waitFor(() => { expect(queryFn).toHaveBeenCalledOnce(); });
    off();
  });

  it("a query the caller calls settled stays fresh (a finished setup isn't asked about at every start)", () => {
    const a = client();
    a.setQueryData(["onboarding"], { phase: "completed", done: true });
    a.setQueryData(["bots"], [{ id: "exec" }]);
    const raw = JSON.stringify({ v: 1, savedAt: 0, state: { queries: a.getQueryCache().getAll().map((q) => ({ queryKey: q.queryKey, queryHash: q.queryHash, state: q.state })), mutations: [] } });
    const b = client();
    restoreQueryCache(b, memoryPersistStore(raw), { now: () => 1, settled: (key) => key[0] === "onboarding" });
    expect(b.getQueryState(["onboarding"])?.isInvalidated).toBe(false);
    expect(b.getQueryState(["bots"])?.isInvalidated).toBe(true);
  });
});

describe("a bad save never stops the app from starting", () => {
  const saved = (queries: unknown[]) => memoryPersistStore(JSON.stringify({ v: 1, savedAt: 0, state: { queries, mutations: [] } }));
  const good = { queryKey: ["bots"], queryHash: '["bots"]', state: { data: [], dataUpdatedAt: 1, status: "success", fetchStatus: "idle", error: null, errorUpdatedAt: 0, errorUpdateCount: 0, dataUpdateCount: 1, fetchFailureCount: 0, fetchFailureReason: null, fetchMeta: null, isInvalidated: false } };

  it.each([
    ["an empty entry", [{}]],
    ["a null entry", [null]],
    ["an entry with no hash or state", [{ queryKey: ["bots"] }]],
    ["a key that is not an array", [{ ...good, queryKey: "bots" }]],
    ["a hash that is not a string", [{ ...good, queryHash: 7 }]],
    ["a state that is not an object", [{ ...good, state: "x" }]],
    ["a state that did not succeed", [{ ...good, state: { ...good.state, status: "error" } }]],
  ])("%s is skipped, the good ones restored", (_name, bad) => {
    const store = saved([...bad, good]);
    const b = client();
    expect(() => restoreQueryCache(b, store, { now: () => 1 })).not.toThrow();
    expect(b.getQueryData(["bots"])).toEqual([]);
  });

  it("a store that throws on load reads as no save, and is cleared", () => {
    const clear = vi.fn();
    const store: PersistStore = { load: () => { throw new Error("denied"); }, save: vi.fn(), clear };
    expect(restoreQueryCache(client(), store, { now: () => 1 })).toEqual({ restored: 0 });
    expect(clear).toHaveBeenCalled();
  });

  it("a store that throws on clear too still starts", () => {
    const store: PersistStore = { load: () => "{nope", save: vi.fn(), clear: () => { throw new Error("denied"); } };
    expect(restoreQueryCache(client(), store, { now: () => 1 })).toEqual({ restored: 0 });
  });
});

describe("the save is flushed when the window goes away", () => {
  it("pagehide writes at once instead of waiting for the throttle", () => {
    vi.useFakeTimers();
    try {
      const store = memoryPersistStore();
      const target = new EventTarget();
      const a = client();
      const stop = persistQueryCache(a, store, { throttleMs: 60_000, leave: target });
      a.setQueryData(["bots"], [{ id: "exec" }]);
      expect(store.load()).toBeNull();
      target.dispatchEvent(new Event("pagehide"));
      expect(store.load()).toContain("exec");
      stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("a hidden window flushes too; nothing pending writes nothing", () => {
    const store = memoryPersistStore();
    const save = vi.spyOn(store, "save");
    const target = new EventTarget();
    const a = client();
    const stop = persistQueryCache(a, store, { throttleMs: 60_000, leave: target, hidden: () => true });
    target.dispatchEvent(new Event("visibilitychange"));
    expect(save).not.toHaveBeenCalled();
    a.setQueryData(["bots"], [{ id: "exec" }]);
    target.dispatchEvent(new Event("visibilitychange"));
    expect(save).toHaveBeenCalledOnce();
    stop();
    a.setQueryData(["bots"], []);
    target.dispatchEvent(new Event("pagehide"));
    expect(save).toHaveBeenCalledOnce();
  });
});

describe("the Inbox's content is never written (S09)", () => {
  it("call transcripts, email snippets, bot messages, threads, proposals and notifications stay in memory", () => {
    for (const key of [qk.calls(), qk.items(), qk.inbox(), qk.inboxThread("t-1"), qk.inboxThreads("forge"), qk.reviews(), qk.notify()]) {
      expect(shouldPersist(key), JSON.stringify(key)).toBe(false);
    }
  });

  it("a save is never written with them, even next to a saved root", () => {
    vi.useFakeTimers();
    try {
      const store = memoryPersistStore();
      const a = client();
      const stop = persistQueryCache(a, store, { throttleMs: 10 });
      a.setQueryData(["bots"], [{ id: "exec" }]);
      a.setQueryData(qk.calls(), { recent: [{ transcript: ["Caller: my card is 4111"] }] });
      a.setQueryData(qk.items(), { items: [{ summary: "Your verification code is 482193" }] });
      a.setQueryData(qk.inbox(), { messages: [{ body: "secret plan" }] });
      a.setQueryData(qk.reviews(), { proposals: [{ payload: { text: "Likes oat milk" } }] });
      vi.advanceTimersByTime(10);
      const saved = store.load() ?? "";
      expect(saved).toContain("exec");
      for (const word of ["4111", "482193", "secret plan", "oat milk"]) expect(saved).not.toContain(word);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a save over its budget drops the biggest roots, not everything (S09)", () => {
  it("keeps the small roots and leaves out the one that would overflow", () => {
    vi.useFakeTimers();
    try {
      const store = memoryPersistStore();
      const a = client();
      const stop = persistQueryCache(a, store, { throttleMs: 10 });
      a.setQueryData(["bots"], [{ id: "exec" }]);
      a.setQueryData(["memory"], { memories: [{ text: "x".repeat(PERSIST_BUDGET_CHARS + 10) }] });
      vi.advanceTimersByTime(10);
      const saved = store.load() ?? "";
      expect(saved.length).toBeLessThanOrEqual(PERSIST_BUDGET_CHARS);
      expect(saved).toContain("exec");
      stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("a store that refuses the write still keeps nothing half-written and does not throw", () => {
    const a = client();
    const store: PersistStore = { load: () => null, save: () => { throw new Error("QuotaExceededError"); }, clear: vi.fn() };
    const target = new EventTarget();
    const stop = persistQueryCache(a, store, { throttleMs: 60_000, leave: target });
    a.setQueryData(["bots"], [{ id: "exec" }]);
    expect(() => { target.dispatchEvent(new Event("pagehide")); }).not.toThrow();
    stop();
  });
});

describe("fromAgo", () => {
  it("says how old a restored view is", () => {
    expect(fromAgo(0, 30_000)).toBe("Updated just now");
    expect(fromAgo(0, 60_000)).toBe("Updated 1 min ago");
    expect(fromAgo(0, 12 * 60_000 + 5)).toBe("Updated 12 min ago");
    expect(fromAgo(0, 3 * 3_600_000)).toBe("Updated 3 h ago");
    expect(fromAgo(0, 2 * 86_400_000)).toBe("Updated 2 days ago");
  });
});
