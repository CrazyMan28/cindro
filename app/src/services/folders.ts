/**
 * Folders (P05): every root Core keeps, where each lives, how it syncs, its conflicts and what was
 * removed. `workspace.*` events read them again (query/invalidation.ts): a file write reads the
 * list, a conflict reads the conflicts. Add a folder and Share always ask, and end on
 * `workspace.roots.changed` (yes), `approval.resolved` (no, or ran out), or — when an event may
 * have been missed (a reconnect) or the ask's time is up — on what `approval.status` says.
 */
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import { folders as copy } from "../copy/strings";
import { CoreError } from "../protocol/contractA/errors";
import type { Conflict, FolderRoot, Inspected, SyncStatus } from "../protocol/contractA/methods/folders";
import { folderRoot } from "../protocol/contractA/methods/folders";
import { qk } from "../query/keys";
import type { BotRow } from "../screens/bots/model";
import { useBotRows } from "./bots";
import { useCoreQuery } from "./coreQuery";
import { isHeld, useCaller } from "./howitworks";
import { coreWords } from "./onboarding";
import { useConnection, useServices } from "./services";

type Obj = Record<string, unknown>;
const str = (v: unknown, d = "") => (typeof v === "string" ? v : d);

export type Bot = Pick<BotRow, "id" | "name">;

/** The bots a folder may belong to or be shared with: never a worker or an archived bot (Core refuses them). */
export function useFolderBots(): Bot[] {
  return useBotRows().rows ?? [];
}

/** Core's computer and each paired device, by id (the `devices.overview` read Devices shows). */
export function usePlaces(): { core: string; devices: Record<string, string> } {
  const data = useCoreQuery(qk.devices(), (link) => link.call("devices.overview", {})).data as Obj | undefined;
  const server = (data?.server ?? {}) as Obj;
  const devices: Record<string, string> = {};
  for (const d of (data?.devices ?? []) as Obj[]) devices[str(d.id)] = str(d.name, str(d.id));
  return { core: str(server.name) || copy.core, devices };
}

/** "lap1" is a paired device; "studio:windows" is a computer by its own name, "Studio". */
export function placeName(key: string, devices: Record<string, string>): string {
  const known = devices[key];
  if (known) return known;
  const host = key.split(":")[0] || key;
  return host.charAt(0).toUpperCase() + host.slice(1);
}

/** A path split after each separator, so it may break there and never mid-word. */
export const pathParts = (path: string): string[] => path.match(/[^/\\]*[/\\]|[^/\\]+$/g) ?? [path];

/** Whether this runs inside the Cindro desktop app (it can choose a folder on this computer). */
export const isDesktopApp = (): boolean => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export function useFolderList(on: boolean): FolderRoot[] | undefined {
  const data = useCoreQuery(qk.folders(), (link) => link.call("workspace.list", {}), { when: on }).data;
  return useMemo(() => data?.roots.map((r) => folderRoot.parse(r)), [data]);
}

export function useRefetchFolders(): () => void {
  const client = useQueryClient();
  return useCallback(() => {
    void client.invalidateQueries({ queryKey: qk.folders(), exact: true });
  }, [client]);
}

const botName = (id: string, bots: Bot[]) => bots.find((b) => b.id === id)?.name ?? id;

/** Who a folder is shared with, beyond its owner. */
export const sharesOf = (root: FolderRoot): [string, string][] =>
  Object.entries(root.shares).filter(([bot, access]) => bot !== root.owner && access !== "none");

/** Whose folder it is, in a few words. */
export const ownerWords = (root: FolderRoot, bots: Bot[]): string =>
  root.id === `primary-${root.owner}` ? copy.own(botName(root.owner, bots)) : copy.owned(botName(root.owner, bots));

/** A closed folder's one line: whose it is, and how many it's shared with. */
export function ownerLine(root: FolderRoot, bots: Bot[]): string {
  const n = sharesOf(root).length;
  return n > 0 ? `${ownerWords(root, bots)} · ${copy.sharedWith(n)}` : ownerWords(root, bots);
}

export const shareLine = (bot: string, access: string, bots: Bot[]): string =>
  access === "read_write" ? copy.canWrite(botName(bot, bots)) : copy.canRead(botName(bot, bots));

const SYNC_EVERY_MS = 60_000;

/** Each folder's sync and first page of conflicts, read with the list so the line says what needs you. */
export function useFolderHealth(roots: FolderRoot[] | undefined) {
  const { link } = useServices();
  const { state } = useConnection();
  const on = !!link && state === "connected";
  const ids = (roots ?? []).map((r) => r.id);
  const syncs = useQueries({
    queries: ids.map((id) => ({
      queryKey: qk.folderSync(id),
      queryFn: () => {
        if (!link) throw new Error("no link");
        return link.call("workspace.sync_status", { root_id: id });
      },
      enabled: on,
      refetchInterval: SYNC_EVERY_MS,
    })),
  });
  const conflicts = useQueries({
    queries: ids.map((id) => ({
      queryKey: qk.folderConflicts(id),
      queryFn: () => {
        if (!link) throw new Error("no link");
        return link.call("workspace.conflicts", { root_id: id });
      },
      enabled: on,
    })),
  });
  const byId: Record<string, { sync: SyncStatus | undefined; conflicts: number }> = {};
  ids.forEach((id, i) => {
    byId[id] = { sync: syncs[i]?.data, conflicts: conflicts[i]?.data?.conflicts.length ?? 0 };
  });
  const toCompare = Object.values(byId).reduce((n, h) => n + h.conflicts, 0);
  const notSyncing = Object.values(byId).filter((h) => h.sync && syncState(h.sync)?.tone === "bad").length;
  return { byId, toCompare, notSyncing };
}

export function useSync(rootId: string) {
  const client = useQueryClient();
  const q = useCoreQuery(qk.folderSync(rootId), (link) => link.call("workspace.sync_status", { root_id: rootId }), { refetchInterval: SYNC_EVERY_MS });
  const retry = useCallback(() => { void client.invalidateQueries({ queryKey: qk.folderSync(rootId), exact: true }); }, [client, rootId]);
  return { sync: q.data, retry };
}

/** A closed folder's sync state, only when it isn't fine. */
export function syncState(s: SyncStatus): { text: string; tone: "bad" | "live" } | undefined {
  if (s.transport === "native") return undefined;
  if (s.error || s.health === "error" || s.health === "offline") return { text: copy.notSyncingLine, tone: "bad" };
  if (s.health === "syncing") return { text: copy.sync.syncing(s.pending), tone: "live" };
  return undefined;
}

/** How a folder syncs, opened: Core's own sentence when it's wrong. */
export function syncLine(s: SyncStatus): { text: string; bad: boolean } {
  if (s.transport === "native") return { text: copy.sync.native, bad: false };
  if (s.error) return { text: s.error, bad: true };
  switch (s.health) {
    case "syncing":
      return { text: copy.sync.syncing(s.pending), bad: false };
    case "synced":
      return { text: copy.sync.synced, bad: false };
    case "offline":
      return { text: copy.sync.offline, bad: true };
    case "error":
      return { text: copy.sync.error, bad: true };
    default:
      return { text: copy.sync.off, bad: false };
  }
}

/** A folder's conflicts: the first page shared with the line, and each further page on Show more. */
export function useConflicts(rootId: string) {
  const { link } = useServices();
  const first = useCoreQuery(qk.folderConflicts(rootId), (l) => l.call("workspace.conflicts", { root_id: rootId })).data;
  const [more, setMore] = useState<{ after: string; items: Conflict[]; next: string } | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  // A page read before the first page changed belongs to the old list.
  const extra = more && first && more.after === first.next ? more : undefined;
  const next = extra ? extra.next : (first?.next ?? "");
  const showMore = useCallback(() => {
    if (!link || !first || !next) return;
    setLoading(true);
    setError(undefined);
    link
      .call("workspace.conflicts", { root_id: rootId, next })
      .then((r) => { setMore({ after: first.next, items: [...(extra?.items ?? []), ...r.conflicts], next: r.next }); })
      .catch((e: unknown) => { setError(coreWords(e)); })
      .finally(() => { setLoading(false); });
  }, [link, first, next, rootId, extra]);
  if (!first) return undefined;
  return { items: [...first.conflicts, ...(extra?.items ?? [])], canMerge: first.can_save_merge, next, showMore, loading, error };
}

export function useRemoved(rootId: string) {
  return useCoreQuery(qk.folderRemoved(rootId), (link) => link.call("workspace.retention.list", { root_id: rootId })).data;
}

// ------------------------------------------------------------------ compare

export interface DiffLine {
  kind: "same" | "original" | "copy";
  text: string;
}

/** Past this many line pairs the two copies are shown whole, one after the other. */
const DIFF_MAX = 4_000_000;

/** The two copies line by line (longest common lines kept; in each change, the original's first). */
export function lineDiff(a: string, b: string): DiffLine[] {
  const x = a.split("\n");
  const y = b.split("\n");
  if (x.length * y.length > DIFF_MAX) {
    return [...x.map((text) => ({ kind: "original" as const, text })), ...y.map((text) => ({ kind: "copy" as const, text }))];
  }
  const w = y.length + 1;
  const lcs = new Uint32Array((x.length + 1) * w);
  for (let i = x.length - 1; i >= 0; i--) {
    for (let j = y.length - 1; j >= 0; j--) {
      lcs[i * w + j] = x[i] === y[j] ? (lcs[(i + 1) * w + j + 1] ?? 0) + 1 : Math.max(lcs[(i + 1) * w + j] ?? 0, lcs[i * w + j + 1] ?? 0);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < x.length && j < y.length) {
    if (x[i] === y[j]) {
      out.push({ kind: "same", text: x[i] ?? "" });
      i += 1;
      j += 1;
    } else if ((lcs[(i + 1) * w + j] ?? 0) >= (lcs[i * w + j + 1] ?? 0)) {
      out.push({ kind: "original", text: x[i] ?? "" });
      i += 1;
    } else {
      out.push({ kind: "copy", text: y[j] ?? "" });
      j += 1;
    }
  }
  for (; i < x.length; i++) out.push({ kind: "original", text: x[i] ?? "" });
  for (; j < y.length; j++) out.push({ kind: "copy", text: y[j] ?? "" });
  return out;
}

/** Where a merge starts: every line of both copies, each change with both sides. */
export function mergeStart(seen: Inspected): string {
  const a = seen.original.text;
  const b = seen.copy.text;
  if (a === undefined || b === undefined) return a ?? b ?? "";
  return lineDiff(a, b).map((l) => l.text).join("\n");
}

export type Resolution = { choice: "keep_both" } | { choice: "save_merge"; path: string; text: string };
/** How a resolve ended: done, a name already taken, a copy changed meanwhile, or another refusal. */
export type Resolved = "done" | "taken" | "changed" | "failed";

/**
 * One conflict compared and resolved. Both revisions go back with the choice. Core answers
 * `conflict` both when a copy changed meanwhile and when a merge's name is taken: the two are read
 * again, and if neither changed it was the name.
 */
export function useCompare(rootId: string, item: Conflict, onDone: (text: string) => void) {
  const { link } = useServices();
  const client = useQueryClient();
  const [seen, setSeen] = useState<Inspected | undefined>(undefined);
  const [inspecting, setInspecting] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [note, setNote] = useState<string | undefined>(undefined);

  const read = useCallback(async (): Promise<Inspected | undefined> => {
    if (!link) return undefined;
    setInspecting(true);
    try {
      const r = await link.call("workspace.conflict.inspect", { copy: item.copy });
      setSeen(r);
      return r;
    } catch (e) {
      setError(coreWords(e));
      return undefined;
    } finally {
      setInspecting(false);
    }
  }, [link, item.copy]);

  const inspect = useCallback(() => {
    setError(undefined);
    setNote(undefined);
    void read();
  }, [read]);

  const resolve = useCallback(
    async (how: Resolution): Promise<Resolved> => {
      if (!link || !seen) return "failed";
      setResolving(true);
      setError(undefined);
      setNote(undefined);
      try {
        const r = await link.call("workspace.resolve_conflict", { copy: item.copy, original_revision: seen.original.revision, copy_revision: seen.copy.revision, ...how });
        const path = how.choice === "save_merge" ? (r.saved_path ?? how.path) : "";
        if (r.resolved === false) {
          setError(copy.notRecorded(path || item.path));
          return "failed";
        }
        await client.invalidateQueries({ queryKey: qk.folderConflicts(rootId), exact: true });
        onDone(how.choice === "keep_both" ? copy.keptBoth(seen.path || item.path) : copy.saved(path));
        return "done";
      } catch (e) {
        if (!(e instanceof CoreError && e.code === "conflict")) {
          setError(coreWords(e));
          return "failed";
        }
        const again = await read();
        if (again && again.original.revision === seen.original.revision && again.copy.revision === seen.copy.revision) {
          setError(coreWords(e));
          return "taken";
        }
        setNote(copy.changedMeanwhile);
        return "changed";
      } finally {
        setResolving(false);
      }
    },
    [link, seen, item.copy, item.path, client, rootId, onDone, read],
  );

  const close = useCallback(() => {
    setSeen(undefined);
    setNote(undefined);
    setError(undefined);
  }, []);

  return { seen, inspecting, resolving, error, note, inspect, resolve, close };
}

// ------------------------------------------------------------------ asks held for your OK

/** Workspace asks run out after 15 minutes when Core doesn't say when. */
const ASK_MS = 15 * 60_000;

export interface AskWords {
  no: string;
  ranOut: string;
  notDone: (why: string) => string;
}

/**
 * A request Core always asks you about (`workspace.request_root`, `workspace.grant.request`):
 * waiting until `workspace.roots.changed` (applied, or its error), a no, or the ask running out.
 * A reconnect (events may have been missed) and the ask's own end read `approval.status`.
 */
export function useAsked(words: AskWords) {
  const { link } = useServices();
  const client = useQueryClient();
  const call = useCaller();
  const [waiting, setWaiting] = useState<{ id: string; until: number } | undefined>(undefined);
  const [ended, setEnded] = useState<{ ok: boolean; no?: boolean; text: string } | undefined>(undefined);
  const { no, ranOut, notDone } = words;

  const end = useCallback((e: { ok: boolean; no?: boolean; text: string }) => {
    setWaiting(undefined);
    setEnded(e);
  }, []);

  useEffect(() => {
    if (!link || !waiting) return;
    const id = waiting.id;
    let live = true;
    const check = () => {
      link
        .call("approval.status", { approval_id: id })
        .then((r) => {
          if (!live || r.state === "pending") return;
          if (r.state.startsWith("allow") || r.state.startsWith("approve")) {
            void client.invalidateQueries({ queryKey: qk.folders(), exact: true });
            end({ ok: true, text: "" });
          } else if (r.state.startsWith("deny") || r.state.startsWith("reject")) end({ ok: false, no: true, text: no });
          else end({ ok: false, text: ranOut });
        })
        .catch(() => undefined);
    };
    const offEvent = link.onEvent((e) => {
      const d = (e.data ?? {}) as Obj;
      if (d.approval_id !== id) return;
      if (e.event === "workspace.roots.changed") {
        end(d.applied === false ? { ok: false, text: notDone(str(d.error, no)) } : { ok: true, text: "" });
      } else if (e.event === "approval.resolved") {
        const decision = str(d.decision).toLowerCase();
        if (decision.startsWith("allow") || decision.startsWith("approve")) return;
        if (decision.startsWith("deny") || decision.startsWith("reject")) end({ ok: false, no: true, text: no });
        else end({ ok: false, text: ranOut });
      }
    });
    let was = link.state;
    const offState = link.onState((s) => {
      if (s === "connected" && was !== "connected") check();
      was = s;
    });
    const timer = setTimeout(check, Math.max(0, waiting.until - Date.now()));
    return () => {
      live = false;
      offEvent();
      offState();
      clearTimeout(timer);
    };
  }, [link, waiting, no, ranOut, notDone, end, client]);

  const ask = useCallback(
    (run: (c: typeof call) => Promise<unknown>) => {
      setEnded(undefined);
      void run(call).then((r) => {
        if (!r) return;
        const o = r as Obj;
        const id = o.approval_id;
        if (isHeld(r) && typeof id === "string") {
          setWaiting({ id, until: typeof o.expires_at === "number" ? o.expires_at : Date.now() + ASK_MS });
        } else setEnded({ ok: true, text: "" });
      });
    },
    [call],
  );
  const reset = useCallback(() => {
    setEnded(undefined);
    call.clear();
  }, [call]);
  return { ask, reset, waiting: waiting !== undefined, ended, error: call.error, busy: call.busy };
}

/** Whole minutes since `ms`. */
export const minutesSince = (ms: number): number => Math.max(0, Math.floor((Date.now() - ms) / 60_000));
