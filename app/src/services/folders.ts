/**
 * Folders (P05): every root Core keeps, where each lives, how it syncs, its conflicts and what was
 * removed. `workspace.*` events read them again (query/invalidation.ts); Add a folder and Share
 * always ask, and end on `workspace.roots.changed` (yes) or `approval.resolved` (no).
 */
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { folders as copy } from "../copy/strings";
import { CoreError } from "../protocol/contractA/errors";
import type { Conflict, FolderRoot, Inspected, SyncStatus } from "../protocol/contractA/methods/folders";
import { folderRoot } from "../protocol/contractA/methods/folders";
import { qk } from "../query/keys";
import { useCoreQuery } from "./coreQuery";
import { isHeld, useCaller } from "./howitworks";
import { coreWords } from "./onboarding";
import { useServices } from "./services";

type Obj = Record<string, unknown>;
const str = (v: unknown, d = "") => (typeof v === "string" ? v : d);

export interface Bot {
  id: string;
  name: string;
}

/** The bots, by name (the same `bots.list` read as Team). */
export function useBotNames(): Bot[] {
  const data = useCoreQuery(qk.bots(), (link) => link.call("bots.list", {})).data;
  return (data?.bots ?? []).map((o: Obj) => {
    const id = str(o.id);
    return { id, name: str((o.identity as Obj | undefined)?.name) || str(o.name) || id };
  });
}

/** Core's computer and each paired device, by id (the `devices.overview` read Devices shows). */
export function usePlaces(): { core: string; devices: Record<string, string> } {
  const data = useCoreQuery(qk.devices(), (link) => link.call("devices.overview", {})).data as Obj | undefined;
  const server = (data?.server ?? {}) as Obj;
  const devices: Record<string, string> = {};
  for (const d of (data?.devices ?? []) as Obj[]) devices[str(d.id)] = str(d.name, str(d.id));
  return { core: str(server.name) || copy.core, devices };
}

/** "lap1" is a paired device; "studio:windows" is a computer by its own name. */
export const placeName = (key: string, devices: Record<string, string>): string => devices[key] ?? key.split(":")[0] ?? key;

export function useFolderList(on: boolean): FolderRoot[] | undefined {
  const data = useCoreQuery(qk.folders(), (link) => link.call("workspace.list", {}), { when: on }).data;
  return data?.roots.map((r) => folderRoot.parse(r));
}

export function useRefetchFolders(): () => void {
  const client = useQueryClient();
  return useCallback(() => {
    void client.invalidateQueries({ queryKey: qk.folders() });
  }, [client]);
}

/** Who owns it and who else may use it, in a line. */
export function ownerLine(root: FolderRoot, bots: Bot[]): string {
  const name = (id: string) => bots.find((b) => b.id === id)?.name ?? id;
  const owner = root.id === `primary-${root.owner}` ? copy.own(name(root.owner)) : copy.owned(name(root.owner));
  const shares = Object.entries(root.shares)
    .filter(([bot, access]) => bot !== root.owner && access !== "none")
    .map(([bot, access]) => (access === "read_write" ? copy.canWrite(name(bot)) : copy.canRead(name(bot))));
  return [owner, ...shares].join(" · ");
}

export function useSync(rootId: string): SyncStatus | undefined {
  return useCoreQuery(qk.folderSync(rootId), (link) => link.call("workspace.sync_status", { root_id: rootId })).data;
}

/** How a folder syncs, in Core's words; `error` is Core's own sentence. */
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

export function useConflicts(rootId: string, on: boolean) {
  return useCoreQuery(qk.folderConflicts(rootId), (link) => link.call("workspace.conflicts", { root_id: rootId }), { when: on }).data;
}

export function useRemoved(rootId: string, on: boolean) {
  return useCoreQuery(qk.folderRemoved(rootId), (link) => link.call("workspace.retention.list", { root_id: rootId }), { when: on }).data;
}

export type Resolution = { choice: "keep_both" } | { choice: "save_merge"; path: string; text: string };

/**
 * One conflict compared and resolved. Both revisions go back with the choice; if either copy
 * changed meanwhile Core says `conflict`, and the two are read again.
 */
export function useCompare(rootId: string, item: Conflict) {
  const { link } = useServices();
  const client = useQueryClient();
  const [seen, setSeen] = useState<Inspected | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [note, setNote] = useState<string | undefined>(undefined);

  const inspect = useCallback(() => {
    if (!link) return;
    setBusy(true);
    setError(undefined);
    link
      .call("workspace.conflict.inspect", { copy: item.copy })
      .then((r) => { setSeen(r); })
      .catch((e: unknown) => { setError(coreWords(e)); })
      .finally(() => { setBusy(false); });
  }, [link, item.copy]);

  const resolve = useCallback(
    (how: Resolution) => {
      if (!link || !seen) return;
      setBusy(true);
      setError(undefined);
      setNote(undefined);
      link
        .call("workspace.resolve_conflict", { copy: item.copy, original_revision: seen.original.revision, copy_revision: seen.copy.revision, ...how })
        .then((r) => {
          setSeen(undefined);
          setNote(how.choice === "keep_both" ? copy.keptBoth : copy.saved(r.saved_path ?? how.path));
          void client.invalidateQueries({ queryKey: qk.folderConflicts(rootId) });
        })
        .catch((e: unknown) => {
          if (e instanceof CoreError && e.code === "conflict") {
            setNote(copy.changedMeanwhile);
            inspect();
            return;
          }
          setError(coreWords(e));
        })
        .finally(() => { setBusy(false); });
    },
    [link, seen, item.copy, client, rootId, inspect],
  );

  return { seen, busy, error, note, inspect, resolve, close: () => { setSeen(undefined); } };
}

/**
 * A request Core always asks you about (`workspace.request_root`, `workspace.grant.request`):
 * waiting until `workspace.roots.changed` (applied, or its error) or a no.
 */
export function useAsked(sayNo: string, notDone: (why: string) => string) {
  const { link } = useServices();
  const call = useCaller();
  const [waiting, setWaiting] = useState<string | undefined>(undefined);
  const [ended, setEnded] = useState<{ ok: boolean; text: string } | undefined>(undefined);

  useEffect(() => {
    if (!link || !waiting) return;
    return link.onEvent((e) => {
      const d = (e.data ?? {}) as Obj;
      if (d.approval_id !== waiting) return;
      if (e.event === "workspace.roots.changed") {
        setWaiting(undefined);
        setEnded(d.applied === false ? { ok: false, text: notDone(str(d.error, sayNo)) } : { ok: true, text: "" });
      } else if (e.event === "approval.resolved") {
        const decision = str(d.decision).toLowerCase();
        if (decision.startsWith("allow") || decision.startsWith("approve")) return;
        setWaiting(undefined);
        setEnded({ ok: false, text: sayNo });
      }
    });
  }, [link, waiting, sayNo, notDone]);

  const ask = useCallback(
    (run: (c: typeof call) => Promise<unknown>) => {
      setEnded(undefined);
      void run(call).then((r) => {
        if (!r) return;
        const id = (r as Obj).approval_id;
        if (isHeld(r) && typeof id === "string") setWaiting(id);
        else setEnded({ ok: true, text: "" });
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
