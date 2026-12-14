/**
 * The Query cache persister (ARCHITECTURE 5.2, PLAN F09). The cache is saved (throttled, and at
 * once when the window goes away) and restored at the next start, so an offline app still shows
 * its last views, marked "From N min ago" from each query's own `dataUpdatedAt`. A restored view
 * is stale: the first screen that reads it refetches once Core answers.
 *
 * Only the roots in PERSIST_ROOTS are written (an allowlist): sign-ins (`auth`) are never written,
 * and nor is any root nobody listed (the vault, secrets and the Activity record, when their units
 * add them). A bad save is skipped entry by entry, never trusted, and never stops the start.
 */
import { dehydrate, hydrate, type DehydratedState, type QueryClient } from "@tanstack/react-query";
import { freshness } from "../copy/strings";
import type { qk } from "./keys";

/** Bumped when the saved shape changes; an older save is dropped. */
const VERSION = 1;
export const PERSIST_MAX_AGE_MS = 7 * 24 * 3_600_000;
export const PERSIST_THROTTLE_MS = 1000;
/**
 * The most one save may hold (characters). Over it, the biggest roots are left out of that save
 * and the rest is written, so one large list can't make every save fail (localStorage's quota is
 * shared with the rest of the app).
 */
export const PERSIST_BUDGET_CHARS = 1_000_000;

type Root = ReturnType<(typeof qk)[keyof typeof qk]>[0];
/** Every query key root, decided: true is saved, false never leaves memory. A new root must be added here. */
const DECIDED: Record<Root, boolean> = {
  bots: true,
  devices: true,
  policy: true,
  models: true,
  memory: true,
  notes: true,
  prefs: true,
  profile: true,
  mode: true,
  voices: true,
  proactive: true,
  workspace: true,
  jobs: true,
  coding: true,
  desktop: true,
  onboarding: true,
  phone: true,
  manifest: true,
  tui: true,
  // The / menu's lists (S05): fine to show from the last visit while Core answers.
  commands: true,
  skills: true,
  agentDefs: true,
  auth: false,
  // The Connected tile (P03): who may use an account and which tools are on must be what Core
  // says now, never a saved guess.
  connected: false,
  // Safety (P06): Off switches, the Safety check and the activity record must be what Core says
  // now; a saved "Everything is on" could hide a switch that is off.
  safety: false,
  // The Vault (P07): which passwords and browser profiles exist and whether a PIN is set are
  // what Core says now; nothing in it is saved, secret or not.
  vault: false,
  // About (P07): usage and Core's update check are only true now; a hook's command may hold a
  // secret the person typed, so hooks are never written down.
  usage: false,
  update: false,
  hooks: false,
  // Live subagents: a saved list would claim work Core hasn't confirmed (X9).
  agents: false,
  // Chat pages (S04): a page holds up to 60 rows of 16k characters each, too big for the
  // saved cache; reopening is instant from memory, and the store keeps every row seen.
  history: false,
  // Image bytes: memory only.
  attachment: false,
  // Plan mode (S05): the pill must show what Core says now, not what it said last time.
  plan: false,
  // One job (S07): its state and steps must be what Core says now.
  job: false,
  // Remote machines (P05): whether a machine is online must be what outpost-mcp says now.
  machines: false,
  // Settings › Folders (P05): the list is fine from the last visit; a folder's sync, its conflicts
  // and its removed files must be what Core says now (and removed paths never go to disk).
  folders: true,
  "folder-sync": false,
  conflicts: false,
  "folder-removed": false,
  // The bot panel (S08): an action's or a task's state, and whether it can be cancelled, must be
  // what Core says now.
  actions: false,
  tasks: false,
  // The Inbox (S09): call transcripts, email snippets, message bodies, notifications and
  // proposals are content (a verification code, a dictated card number), never written.
  calls: false,
  items: false,
  notify: false,
  review: false,
  inbox: false,
  // File listings (S08): a manifest is up to 5000 rows a bot, which would fill the saved cache.
  files: false,
  // A warmed bot panel holds live tasks and state: a saved one would claim what Core hasn't said (X9).
  panel: false,
  // Ask (S10): chat titles are fine from the last visit; search answers are per query and stale
  // at once, so they stay in memory.
  sessions: true,
  search: false,
  // Settings (S12): a switch must show what Core says now. Core's version is fine from last time.
  settings: false,
  status: true,
};
const roots = (keep: boolean) => new Set(Object.entries(DECIDED).filter(([, v]) => v === keep).map(([k]) => k));
/** The query key roots that are saved. Anything else stays in memory. */
export const PERSIST_ROOTS: ReadonlySet<string> = roots(true);
/** The roots decided never to leave memory (sign-ins). Roots not in either set are not saved either. */
export const NEVER_PERSIST: ReadonlySet<string> = roots(false);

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

/**
 * Parts of a saved root that never leave memory: what bots may use on a device and Sharing are
 * switches, which must show what Core says now, never a saved guess (P04).
 */
const NEVER_PERSIST_PARTS: Readonly<Record<string, ReadonlySet<string>>> = { devices: new Set(["lend", "sharing"]) };

export function shouldPersist(key: readonly unknown[]): boolean {
  if (typeof key[0] !== "string" || !PERSIST_ROOTS.has(key[0])) return false;
  const part = key[1];
  return !(typeof part === "string" && NEVER_PERSIST_PARTS[key[0]]?.has(part));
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

type SavedQuery = DehydratedState["queries"][number];
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** One saved query, checked before hydrate ever sees it: a key, a hash, and a state that succeeded. */
function validQuery(q: unknown): q is SavedQuery {
  return (
    isObj(q) &&
    Array.isArray(q.queryKey) &&
    typeof q.queryHash === "string" &&
    isObj(q.state) &&
    q.state.status === "success" &&
    typeof q.state.dataUpdatedAt === "number" &&
    shouldPersist(q.queryKey)
  );
}

const quietly = (fn: () => void) => {
  try {
    fn();
  } catch {
    // A refused store: the app still starts, from memory.
  }
};

export interface RestoreOpts {
  now?: () => number;
  /**
   * A restored query this says is final keeps its freshness (its own staleTime decides): a
   * finished setup isn't asked about at every start (S11). Every other one is marked stale.
   */
  settled?: (queryKey: readonly unknown[], data: unknown) => boolean;
}

export function restoreQueryCache(client: QueryClient, store: PersistStore, opts: RestoreOpts = {}): { restored: number } {
  const now = opts.now ?? Date.now;
  try {
    const raw = store.load();
    if (raw === null) return { restored: 0 };
    const saved = parse(raw);
    if (!saved || saved.v !== VERSION || now() - saved.savedAt > PERSIST_MAX_AGE_MS) {
      quietly(() => { store.clear(); });
      return { restored: 0 };
    }
    const queries = (saved.state.queries as unknown[]).filter(validQuery);
    hydrate(client, { queries, mutations: [] });
    // A restored view is from an earlier run: stale, so the first screen that reads it refetches
    // (staleTime is Infinity and the first connect invalidates nothing, F08).
    for (const q of queries) {
      if (opts.settled?.(q.queryKey, q.state.data) === true) continue;
      void client.invalidateQueries({ queryKey: q.queryKey, exact: true, refetchType: "none" });
    }
    return { restored: queries.length };
  } catch {
    quietly(() => { store.clear(); });
    return { restored: 0 };
  }
}

export interface PersistOpts {
  throttleMs?: number;
  now?: () => number;
  /** Where `pagehide` and `visibilitychange` fire (the window); none in a non-browser runtime. */
  leave?: EventTarget | null;
  /** Whether the page is hidden now (for `visibilitychange`). */
  hidden?: () => boolean;
}

const browserLeave = (): EventTarget | null => (typeof window === "undefined" ? null : window);
const browserHidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";

/** The save as JSON, with the biggest roots left out until it fits PERSIST_BUDGET_CHARS. */
function withinBudget(saved: Saved): string {
  let raw = JSON.stringify(saved);
  if (raw.length <= PERSIST_BUDGET_CHARS) return raw;
  const size = new Map<string, number>();
  for (const q of saved.state.queries) {
    const root = String(q.queryKey[0]);
    size.set(root, (size.get(root) ?? 0) + JSON.stringify(q).length);
  }
  const biggest = [...size.entries()].sort((a, b) => b[1] - a[1]).map(([root]) => root);
  const dropped = new Set<string>();
  for (const root of biggest) {
    dropped.add(root);
    const queries = saved.state.queries.filter((q) => !dropped.has(String(q.queryKey[0])));
    raw = JSON.stringify({ ...saved, state: { ...saved.state, queries } });
    if (raw.length <= PERSIST_BUDGET_CHARS) break;
  }
  return raw;
}

export function persistQueryCache(client: QueryClient, store: PersistStore, opts: PersistOpts = {}): () => void {
  const throttleMs = opts.throttleMs ?? PERSIST_THROTTLE_MS;
  const now = opts.now ?? Date.now;
  const leave = opts.leave === undefined ? browserLeave() : opts.leave;
  const hidden = opts.hidden ?? browserHidden;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const write = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    const state = dehydrate(client, {
      shouldDehydrateQuery: (q) => q.state.status === "success" && shouldPersist(q.queryKey),
      shouldDehydrateMutation: () => false,
    });
    try {
      store.save(withinBudget({ v: VERSION, savedAt: now(), state }));
    } catch {
      // A full or refused store keeps the last save; the app still works from memory.
    }
  };
  const off = client.getQueryCache().subscribe((e) => {
    if (e.type !== "updated" && e.type !== "added" && e.type !== "removed") return;
    timer ??= setTimeout(write, throttleMs);
  });
  // Closing or hiding the window flushes a pending save at once (the throttle may never fire).
  const flush = () => { if (timer !== undefined) write(); };
  const onVisibility = () => { if (hidden()) flush(); };
  leave?.addEventListener("pagehide", flush);
  leave?.addEventListener("visibilitychange", onVisibility);
  return () => {
    off();
    leave?.removeEventListener("pagehide", flush);
    leave?.removeEventListener("visibilitychange", onVisibility);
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
