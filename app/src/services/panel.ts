/**
 * A bot's panel (S08, DESIGN §6.6): what its three tabs read and write. Safe changes (hiding a
 * suggestion, notes, queueing a task) show at once and go back, with Core's words, if Core
 * refuses (BRIEF §4). Files go through the desktop's `workspace.*` or the phone's
 * `workspace.mobile.*`, by the link's role; a download is checked against Core's sha256 first.
 */
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { panel as t } from "../copy/strings";
import { ms } from "../design/motion";
import type { ActionRow, HoldRow, MemoryRow, Note, Panel, TaskRow } from "../protocol/contractA/methods/panel";
import { CoreError } from "../protocol/contractA/errors";
import { qk } from "../query/keys";
import type { Job } from "../store/ingest";
import { useCoreQuery } from "./coreQuery";
import { useAppData, useServices, useToasts } from "./services";

const MiB = 1024 * 1024;
/** Core's file limits: the desktop's workspace files, and a phone upload. */
export const UPLOAD_LIMIT = { desktop: 16 * MiB, phone: 11 * MiB } as const;
/** The Tasks tab reads the task list again this often while shown: Core sends no task event. */
export const TASKS_POLL_MS = 5_000;

const coreWords = (e: unknown, fallback: string) =>
  e instanceof CoreError && (e.code === "bad_request" || e.code === "too_large") && e.message ? e.message : fallback;

// ------------------------------------------------------------------ the panel

export const PANEL_TABS = ["activity", "tasks", "library"] as const;
export type PanelTab = (typeof PANEL_TABS)[number];

/** Tabs asked for from elsewhere (S10: an Ask pick opens a memory in Library, a task in Tasks). */
const tabWanted = new Map<string, PanelTab>();
const tabListeners = new Set<() => void>();

/** Asks `botId`'s panel to show `tab`, now if it is on screen, else when it next is. */
export function openPanelTab(botId: string, tab: PanelTab): void {
  tabWanted.set(botId, tab);
  for (const l of [...tabListeners]) l();
}

/** Calls `show` with the tab asked for this bot (openPanelTab), once per ask. */
export function usePanelTabRequest(botId: string, show: (tab: PanelTab) => void): void {
  const latest = useRef(show);
  useEffect(() => { latest.current = show; });
  useEffect(() => {
    const take = () => {
      const tab = tabWanted.get(botId);
      if (!tab) return;
      tabWanted.delete(botId);
      latest.current(tab);
    };
    take();
    tabListeners.add(take);
    return () => { tabListeners.delete(take); };
  }, [botId]);
}

export function usePanel(botId: string) {
  return useCoreQuery(qk.botPanel(botId), (link) => link.call("bots.panel", { id: botId }));
}

/**
 * Hides a suggestion at once (in this render, before the cache's batched notify); it comes back,
 * with a toast, if Core refuses.
 */
export function useHideSuggestion(botId: string): { hidden: ReadonlySet<string>; hide: (id: string) => void } {
  const { link } = useServices();
  const client = useQueryClient();
  const { show } = useToasts();
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const hide = useCallback((id: string) => {
    if (!link) return;
    const key = qk.botPanel(botId);
    const before = client.getQueryData<Panel>(key);
    setHidden((h) => new Set(h).add(id));
    if (before) client.setQueryData<Panel>(key, { ...before, suggestions: before.suggestions.filter((s) => s.id !== id) });
    link.call("bots.suggestion.hide", { id: botId, suggestion_id: id }).catch(() => {
      if (before) client.setQueryData<Panel>(key, before);
      setHidden((h) => {
        const next = new Set(h);
        next.delete(id);
        return next;
      });
      show(t.activity.hideFailed);
    });
  }, [botId, client, link, show]);
  return { hidden, hide };
}

/** This chat's jobs the store holds, newest first. */
export function useChatJobs(sid: string | undefined): Job[] {
  const jobs = useAppData((d) => d.jobs);
  return useMemo(
    () => (sid ? Object.values(jobs).filter((j) => j.session_id === sid).sort((a, b) => b.seenAt - a.seenAt) : []),
    [jobs, sid],
  );
}

// ------------------------------------------------------------------ action history

export function useActions(sid: string | undefined) {
  const q = useCoreQuery(qk.actionList(sid ?? ""), (link) => link.call("action.list", { session_id: sid ?? "", limit: 30 }), { when: !!sid });
  const rows: ActionRow[] = useMemo(() => [...(q.data?.actions ?? [])].sort((a, b) => b.created_at - a.created_at), [q.data]);
  return { rows, loaded: q.data !== undefined };
}

export function useCancelAction(): (id: string) => void {
  const { link } = useServices();
  const client = useQueryClient();
  const { show } = useToasts();
  return useCallback((id: string) => {
    if (!link) return;
    link.call("action.cancel", { action_id: id }).then(
      () => client.invalidateQueries({ queryKey: qk.actions() }),
      () => { show(t.activity.cancelFailed); },
    );
  }, [client, link, show]);
}

// ------------------------------------------------------------------ tasks and holds

const OPTIMISTIC = "pending:";

/** Tasks given here, kept until Core's list shows them (so a read racing the create can't hide them). */
function useFreshTasks(): TaskRow[] {
  const q = useQuery({ queryKey: qk.freshTasks(), queryFn: () => [] as TaskRow[], initialData: [] as TaskRow[], staleTime: Infinity });
  return q.data;
}

/** This bot's tasks (its own, or run in its chat), newest first; read again while `shown`. */
export function useBotTasks(botId: string, sid: string | undefined, shown: boolean) {
  const q = useCoreQuery(qk.tasks(), (link) => link.call("task.list", { limit: 200 }), shown ? { refetchInterval: TASKS_POLL_MS } : {});
  const fresh = useFreshTasks();
  const rows: TaskRow[] = useMemo(() => {
    const listed = q.data?.tasks ?? [];
    const ids = new Set(listed.map((w) => w.id));
    return [...fresh.filter((w) => !ids.has(w.id)), ...listed]
      .filter((w) => w.owner_agent === botId || (!!sid && w.session_id === sid))
      .sort((a, b) => b.created - a.created);
  }, [q.data, fresh, botId, sid]);
  // Once Core's list has a task given here, the stand-in goes.
  const client = useQueryClient();
  useEffect(() => {
    const listed = new Set((q.data?.tasks ?? []).map((w) => w.id));
    if (fresh.some((w) => listed.has(w.id))) client.setQueryData<TaskRow[]>(qk.freshTasks(), (rows) => (rows ?? []).filter((w) => !listed.has(w.id)));
  }, [q.data, fresh, client]);
  return { rows, loaded: q.data !== undefined || fresh.length > 0 };
}

/** Gives the bot a task, now or from `notBefore`: shown at once, gone again if Core refuses. */
export function useQueueTask(botId: string): (text: string, notBefore?: number) => void {
  const { link } = useServices();
  const client = useQueryClient();
  const { show } = useToasts();
  return useCallback((text: string, notBefore?: number) => {
    const prompt = text.trim();
    if (!link || !prompt) return;
    const title = prompt.slice(0, 60);
    const spec = notBefore === undefined ? {} : { not_before: notBefore };
    const now = Date.now();
    const temp: TaskRow = { id: `${OPTIMISTIC}${String(now)}`, title, prompt, status: "pending", owner_agent: botId, session_id: "", spec, created: now };
    const fresh = (f: (rows: TaskRow[]) => TaskRow[]) => { client.setQueryData<TaskRow[]>(qk.freshTasks(), (rows) => f(rows ?? [])); };
    fresh((rows) => [temp, ...rows]);
    link.call("task.create", { title, prompt, owner_agent: botId, ...(notBefore === undefined ? {} : { spec }) }).then(
      // Core's own row replaces the stand-in until its list has it; the Tasks tab's poll reads it.
      (r) => { fresh((rows) => rows.map((w) => (w.id === temp.id ? { ...w, ...r.task, created: w.created } : w))); },
      (e: unknown) => {
        fresh((rows) => rows.filter((w) => w.id !== temp.id));
        show(coreWords(e, t.tasks.failed));
      },
    );
  }, [botId, client, link, show]);
}

export function useCancelTask(): (id: string) => void {
  const { link } = useServices();
  const client = useQueryClient();
  const { show } = useToasts();
  return useCallback((id: string) => {
    if (!link || id.startsWith(OPTIMISTIC)) return;
    link.call("task.cancel", { id }).then(
      () => client.invalidateQueries({ queryKey: qk.tasks() }),
      () => { show(t.tasks.cancelFailed); },
    );
  }, [client, link, show]);
}

export function useHolds(botId: string): HoldRow[] {
  const q = useCoreQuery(qk.holds(botId), (link) => link.call("ledger.list", { target: botId }));
  return q.data?.holds ?? [];
}

/** When this view first showed (for "Starts …" words that need no ticking clock). */
export function useShownAt(): number {
  const [at] = useState(() => Date.now());
  return at;
}

/** "Later" times: in an hour, this evening (until 6 pm), tomorrow at 9 am. */
export function laterTimes(now: number): { hour: number; evening?: number; morning: number } {
  const evening = new Date(now);
  evening.setHours(18, 0, 0, 0);
  const morning = new Date(now);
  morning.setDate(morning.getDate() + 1);
  morning.setHours(9, 0, 0, 0);
  return { hour: now + 3_600_000, ...(evening.getTime() > now ? { evening: evening.getTime() } : {}), morning: morning.getTime() };
}

// ------------------------------------------------------------------ memory and skills

export function useBotMemory(botId: string): { rows: MemoryRow[]; loaded: boolean } {
  const q = useCoreQuery(qk.botMemory(botId), (link) => link.call("memory.list", { owner: botId, limit: 200 }));
  return { rows: q.data?.memories ?? [], loaded: q.data !== undefined };
}

export interface SkillRow {
  name: string;
  description: string;
}

export function useSkillRows(): { rows: SkillRow[]; loaded: boolean } {
  const q = useCoreQuery(qk.skills(), (link) => link.call("skills.list", {}));
  const rows = useMemo(
    () => (q.data?.skills ?? []).map((s) => {
      const o = s as Record<string, unknown>;
      return { name: typeof o.name === "string" ? o.name : "", description: typeof o.description === "string" ? o.description : "" };
    }).filter((s) => s.name),
    [q.data],
  );
  return { rows, loaded: q.data !== undefined };
}

// ------------------------------------------------------------------ notes

type NoteList = { notes: Note[] };

export function useNotes(): { rows: Note[]; loaded: boolean } {
  const q = useCoreQuery(qk.notes(), (link) => link.call("notes.list", {}));
  const rows = useMemo(() => [...(q.data?.notes ?? [])].sort((a, b) => b.updated - a.updated), [q.data]);
  return { rows, loaded: q.data !== undefined };
}

export interface NoteActions {
  save: (draft: { id?: string; title: string; body: string }) => void;
  remove: (note: Note) => void;
}

/** Notes change at once (BRIEF §4): a refusal puts the list back; a remove waits 6 s for Undo. */
export function useNoteActions(): NoteActions {
  const { link } = useServices();
  const client = useQueryClient();
  const { show } = useToasts();
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const live = timers.current;
    return () => { for (const id of live) clearTimeout(id); };
  }, []);

  const save = useCallback((draft: { id?: string; title: string; body: string }) => {
    if (!link) return;
    const before = client.getQueryData<NoteList>(qk.notes());
    const id = draft.id ?? `${OPTIMISTIC}${String(Date.now())}`;
    const shown: Note = { id, title: draft.title, body: draft.body, updated: Date.now() };
    client.setQueryData<NoteList>(qk.notes(), (b) => ({ ...b, notes: [shown, ...(b?.notes ?? []).filter((n) => n.id !== id)] }));
    const params = draft.id ? { id: draft.id, title: draft.title, body: draft.body } : { title: draft.title, body: draft.body };
    link.call("notes.put", params).then(
      (r) => {
        client.setQueryData<NoteList>(qk.notes(), (b) => b && { ...b, notes: b.notes.map((n) => (n.id === id ? { ...n, id: r.id } : n)) });
        void client.invalidateQueries({ queryKey: qk.notes() });
      },
      (e: unknown) => {
        client.setQueryData<NoteList>(qk.notes(), (b) => (before ? { ...b, ...before } : b && { ...b, notes: b.notes.filter((n) => n.id !== id) }));
        show(coreWords(e, t.library.noteFailed));
      },
    );
  }, [client, link, show]);

  const remove = useCallback((note: Note) => {
    if (!link) return;
    const putBack = () => { client.setQueryData<NoteList>(qk.notes(), (b) => b && { ...b, notes: [note, ...b.notes.filter((n) => n.id !== note.id)] }); };
    client.setQueryData<NoteList>(qk.notes(), (b) => b && { ...b, notes: b.notes.filter((n) => n.id !== note.id) });
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      link.call("notes.remove", { id: note.id }).then(
        () => client.invalidateQueries({ queryKey: qk.notes() }),
        () => {
          putBack();
          show(t.library.removeFailed);
        },
      );
    }, ms("undoHold"));
    timers.current.add(timer);
    show(t.library.removed(note.title), {
      label: t.library.undo,
      run: () => {
        clearTimeout(timer);
        timers.current.delete(timer);
        putBack();
      },
    });
  }, [client, link, show]);

  return { save, remove };
}

// ------------------------------------------------------------------ files

export interface FileEntry {
  name: string;
  /** Relative to the folder's root. */
  path: string;
  folder: boolean;
  size: number;
}

export interface FilesView {
  /** Core has said what is here. */
  loaded: boolean;
  /** The bot has no folder Core can show. */
  none: boolean;
  dir: string;
  open: (dir: string) => void;
  entries: FileEntry[];
  hasMore: boolean;
  loadMore: () => void;
  canUpload: boolean;
  limit: number;
  download: (e: FileEntry) => void;
  upload: (file: File) => void;
}

const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

/** The direct children of `dir` in a flat manifest: folders first, then files, by name. */
export function childrenOf(files: readonly { path: string; size: number }[], dir: string): FileEntry[] {
  const prefix = dir ? `${dir}/` : "";
  const folders = new Map<string, FileEntry>();
  const out: FileEntry[] = [];
  for (const f of files) {
    if (!f.path.startsWith(prefix)) continue;
    const rest = f.path.slice(prefix.length);
    const slash = rest.indexOf("/");
    if (slash < 0) out.push({ name: rest, path: f.path, folder: false, size: f.size });
    else {
      const name = rest.slice(0, slash);
      if (!folders.has(name)) folders.set(name, { name, path: join(dir, name), folder: true, size: 0 });
    }
  }
  const byName = (a: FileEntry, b: FileEntry) => a.name.localeCompare(b.name);
  return [...[...folders.values()].sort(byName), ...out.sort(byName)];
}

const toB64 = (bytes: Uint8Array) => {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
};
const fromB64 = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

export async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function saveBytes(bytes: Uint8Array<ArrayBuffer>, name: string) {
  const url = URL.createObjectURL(new Blob([bytes]));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

const readFile = (file: File): Promise<Uint8Array<ArrayBuffer>> =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => { resolve(new Uint8Array(r.result as ArrayBuffer)); };
    r.onerror = () => { reject(r.error ?? new Error("read failed")); };
    r.readAsArrayBuffer(file);
  });

const sizeWords = (bytes: number) => `${String(Math.round(bytes / MiB))} MB`;

/** One bot's files, on whichever channel this app speaks. */
export function useFiles(botId: string): FilesView {
  const { link } = useServices();
  const phone = link?.role === "phone";
  const desktop = useDesktopFiles(botId, !phone);
  const mobile = useMobileFiles(botId, phone);
  return phone ? mobile : desktop;
}

function useFileHelpers() {
  const { show } = useToasts();
  const verifyAndSave = useCallback(async (b64: string, sha: string, name: string) => {
    const bytes = fromB64(b64);
    if ((await sha256Hex(bytes)) !== sha) {
      show(t.library.changed);
      return;
    }
    saveBytes(bytes, name);
  }, [show]);
  const check = useCallback(async (file: File, limit: number): Promise<string | undefined> => {
    if (file.size > limit) {
      show(t.library.tooBig(sizeWords(limit)));
      return undefined;
    }
    return toB64(await readFile(file));
  }, [show]);
  const uploadFailed = useCallback((e: unknown) => {
    show(e instanceof CoreError && e.code === "conflict" ? t.library.exists : t.library.uploadFailed);
  }, [show]);
  return { show, verifyAndSave, check, uploadFailed };
}

function useDesktopFiles(botId: string, on: boolean): FilesView {
  const { link } = useServices();
  const client = useQueryClient();
  const [dir, setDir] = useState("");
  const help = useFileHelpers();
  const roots = useCoreQuery(qk.workspaceRoots(botId), (l) => l.call("workspace.list", { bot: botId }), { when: on });
  const root = roots.data?.roots.find((r) => r.owner === botId);
  const manifest = useCoreQuery(qk.workspaceManifest(botId), (l) => l.call("workspace.manifest", { bot: botId }), { when: on && !!root });
  const entries = useMemo(() => childrenOf(manifest.data?.files ?? [], dir), [manifest.data, dir]);
  return {
    loaded: roots.data !== undefined && (!root || manifest.data !== undefined),
    none: roots.data !== undefined && !root,
    dir,
    open: setDir,
    entries,
    hasMore: false,
    loadMore: () => undefined,
    canUpload: !!root && root.owner_access !== "read",
    limit: UPLOAD_LIMIT.desktop,
    download: (e) => {
      if (!link) return;
      link.call("workspace.read", { bot: botId, path: e.path }).then(
        (r) => help.verifyAndSave(r.data_b64, r.sha256, e.name),
        () => { help.show(t.library.downloadFailed); },
      );
    },
    upload: (file) => {
      // Too big is refused before anything else, even while the folder is still loading.
      void help.check(file, UPLOAD_LIMIT.desktop).then((data) => {
        if (data === undefined || !link) return;
        // An empty base_sha is create-only: a file already there is Core's `conflict`.
        link.call("workspace.write", { bot: botId, path: join(dir, file.name), data_b64: data, base_sha: "" }).then(
          () => client.invalidateQueries({ queryKey: qk.workspaceManifest(botId) }),
          help.uploadFailed,
        );
      });
    },
  };
}

function useMobileFiles(botId: string, on: boolean): FilesView {
  const { link } = useServices();
  const client = useQueryClient();
  const [dir, setDir] = useState("");
  const help = useFileHelpers();
  const roots = useCoreQuery(qk.mobileRoots(), (l) => l.call("workspace.mobile.roots", {}), { when: on });
  const root = roots.data?.roots.find((r) => r.owner === botId);
  const pages = useInfiniteQuery({
    queryKey: qk.mobileEntries(root?.id ?? "", dir),
    queryFn: ({ pageParam }) => {
      if (!link || !root) throw new Error("no link");
      return link.call("workspace.mobile.entries", { root_id: root.id, directory: dir, after: pageParam });
    },
    initialPageParam: "",
    getNextPageParam: (last) => last.next || undefined,
    enabled: on && !!link && !!root,
  });
  const entries = useMemo(
    () => (pages.data?.pages ?? []).flatMap((p) => p.entries.map((e) => ({ name: e.name, path: join(dir, e.name), folder: e.directory, size: e.size }))),
    [pages.data, dir],
  );
  return {
    loaded: roots.data !== undefined && (!root || pages.data !== undefined),
    none: roots.data !== undefined && !root,
    dir,
    open: setDir,
    entries,
    hasMore: pages.hasNextPage,
    loadMore: () => { void pages.fetchNextPage(); },
    canUpload: root?.can_upload === true,
    limit: UPLOAD_LIMIT.phone,
    download: (e) => {
      if (!link || !root) return;
      link.call("workspace.mobile.read", { root_id: root.id, path: e.path }).then(
        (r) => help.verifyAndSave(r.data_b64, r.sha256, e.name),
        () => { help.show(t.library.downloadFailed); },
      );
    },
    upload: (file) => {
      void help.check(file, UPLOAD_LIMIT.phone).then((data) => {
        if (data === undefined || !link || !root) return;
        link.call("workspace.mobile.upload", { root_id: root.id, directory: dir, name: file.name, data_b64: data }).then(
          () => client.invalidateQueries({ queryKey: qk.mobileEntries(root.id, dir) }),
          help.uploadFailed,
        );
      });
    },
  };
}

/** A time from now in a few words: "3:00 PM" today, else "Tue 9:00 AM". */
export function whenWords(at: number, now: number): string {
  const d = new Date(at);
  const sameDay = new Date(now).toDateString() === d.toDateString();
  return d.toLocaleString([], sameDay ? { hour: "numeric", minute: "2-digit" } : { weekday: "short", hour: "numeric", minute: "2-digit" });
}
