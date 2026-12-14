/**
 * A bot's panel (S08, DESIGN §6.6): what its three tabs read and write. Safe changes (hiding a
 * suggestion, notes, giving a task) show at once with a 6-second Undo and go back, with Core's
 * words and a way to try again, if Core refuses (BRIEF §4). Files go through the desktop's
 * `workspace.*` or the phone's `workspace.mobile.*`, by the link's role; a download is checked
 * against Core's sha256 first.
 *
 * What is waiting on Core (a note being saved or removed, a hidden suggestion, a task just given)
 * and which tab each bot shows live in one small store per app (beside its query cache), not in
 * the components: leaving the tab, the bot or the sheet never loses a change, and a refetch
 * never undoes one.
 */
import { type QueryClient, useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";
import { panel as t } from "../copy/strings";
import type { ActionRow, HoldRow, ManifestFile, MemoryRow, Note, Suggestion, TaskRow } from "../protocol/contractA/methods/panel";
import { CoreError } from "../protocol/contractA/errors";
import { qk } from "../query/keys";
import type { Job } from "../store/ingest";
import { EXEC_BOT } from "../store/selectors/activity";
import { b64ToBytes, bytesToB64, saveBytes } from "./bytes";
import { useChatSession } from "./chat";
import { prefillDraft } from "./composer";
import { useCoreQuery } from "./coreQuery";
import { useAppData, useConnection, useServices, useToasts } from "./services";

const MiB = 1024 * 1024;
/** Core's file limits: the desktop's workspace files, and a phone upload. */

/** Wall-clock stamp for rows made in an event handler (never called in render). */
function stamp(): number {
  return Date.now();
}

export const UPLOAD_LIMIT = { desktop: 16 * MiB, phone: 11 * MiB } as const;
/** The Tasks tab reads the task list and the holds again this often while shown: Core sends no event for them. */
export const TASKS_POLL_MS = 5_000;
/**
 * How many tasks one read asks for. `task.list` is the whole fabric, newest first, and Core has no
 * owner filter yet, so a busy system can push a bot's oldest tasks past it.
 */
export const TASKS_LIMIT = 200;

const coreWords = (e: unknown, fallback: string) =>
  e instanceof CoreError && (e.code === "bad_request" || e.code === "too_large") && e.message ? e.message : fallback;
const codeOf = (e: unknown) => (e instanceof CoreError ? e.code : "");

/** A read's state for the screen: still coming (outlines), failed (with Try again), or here. */
export interface ReadState {
  loading: boolean;
  failed: boolean;
  retry: () => void;
}

function readState(q: { isPending: boolean; isFetching: boolean; isError: boolean; refetch: () => Promise<unknown> }): ReadState {
  return { loading: q.isPending && q.isFetching, failed: q.isError, retry: () => { void q.refetch(); } };
}

// ------------------------------------------------------------------ the panel's own store

export type PanelTab = "activity" | "tasks" | "library" | "setup";

export interface NoteDraft {
  id?: string;
  title: string;
  body: string;
}

interface PanelLocal {
  /** The tab each bot shows, while the app runs (DESIGN §6.6). */
  tabs: Readonly<Record<string, PanelTab>>;
  /** Notes removed here whose Undo is still open, or whose remove is on its way. */
  removing: Readonly<Record<string, Note>>;
  /** Notes saved here that Core hasn't confirmed: by id, or a stand-in id for a new one. */
  saving: Readonly<Record<string, Note>>;
  /** Suggestions hidden here (`bot` + newline + id). */
  hidden: ReadonlySet<string>;
  /** Tasks given here that Core's list has not shown yet. */
  fresh: readonly TaskRow[];
  /** The open note editor; a refused save comes back here with what was typed. */
  draft: NoteDraft | undefined;
  /** The sheet closed because the window grew: the side panel takes focus. */
  focusHead: boolean;
}

const stores = new WeakMap<QueryClient, StoreApi<PanelLocal>>();

function localOf(client: QueryClient): StoreApi<PanelLocal> {
  let s = stores.get(client);
  if (!s) {
    s = createStore<PanelLocal>()(() => ({ tabs: {}, removing: {}, saving: {}, hidden: new Set(), fresh: [], draft: undefined, focusHead: false }));
    stores.set(client, s);
  }
  return s;
}

function usePanelLocal<T>(select: (s: PanelLocal) => T): T {
  return useStore(localOf(useQueryClient()), select);
}

const without = <V>(rec: Readonly<Record<string, V>>, key: string): Record<string, V> =>
  Object.fromEntries(Object.entries(rec).filter(([k]) => k !== key));

/** The tab a bot's panel shows, kept per bot for both the side column and the sheet. */
export function usePanelTab(botId: string): [PanelTab, (tab: PanelTab) => void] {
  const client = useQueryClient();
  const tab = usePanelLocal((s) => s.tabs[botId] ?? "activity");
  const set = useCallback((next: PanelTab) => {
    const s = localOf(client);
    s.setState({ tabs: { ...s.getState().tabs, [botId]: next } });
  }, [client, botId]);
  return [tab, set];
}

/**
 * Shows `tab` in `botId`'s panel (S10: an Ask pick opens a memory or note in Library, a task in
 * Tasks): the panel's kept tab, so a panel on screen switches at once and one opened next shows it.
 */
export function openPanelTab(client: QueryClient, botId: string, tab: PanelTab): void {
  const s = localOf(client);
  s.setState({ tabs: { ...s.getState().tabs, [botId]: tab } });
}

/** The side panel's heading should take focus once (the sheet it replaced had it). */
export function useFocusHead(): { wanted: boolean; ask: () => void; done: () => void } {
  const client = useQueryClient();
  const wanted = usePanelLocal((s) => s.focusHead);
  return {
    wanted,
    ask: useCallback(() => { localOf(client).setState({ focusHead: true }); }, [client]),
    done: useCallback(() => { localOf(client).setState({ focusHead: false }); }, [client]),
  };
}

// ------------------------------------------------------------------ the panel

export function usePanel(botId: string) {
  return useCoreQuery(qk.botPanel(botId), (link) => link.call("bots.panel", { id: botId }));
}

export function usePanelRead(botId: string): ReadState & { answered: boolean } {
  const q = usePanel(botId);
  return { ...readState(q), answered: q.data !== undefined };
}

const hideKey = (botId: string, id: string) => `${botId}\n${id}`;

/**
 * Hides a suggestion at once, with Undo; Core is told when the Undo runs out, whatever is on
 * screen by then. If Core refuses, it comes back with Try again.
 */
export function useSuggestions(botId: string, list: readonly Suggestion[]): { shown: Suggestion[]; hide: (s: Suggestion) => void } {
  const { link } = useServices();
  const client = useQueryClient();
  const { show } = useToasts();
  const hidden = usePanelLocal((s) => s.hidden);
  const shown = useMemo(() => list.filter((g) => !hidden.has(hideKey(botId, g.id))), [list, hidden, botId]);
  const hide = useMemo(() => {
    const store = localOf(client);
    const set = (key: string, on: boolean) => {
      const next = new Set(store.getState().hidden);
      if (on) next.add(key);
      else next.delete(key);
      store.setState({ hidden: next });
    };
    const go = (g: Suggestion) => {
      if (!link) return;
      const key = hideKey(botId, g.id);
      set(key, true);
      const commit = () => {
        link.call("bots.suggestion.hide", { id: botId, suggestion_id: g.id }).catch(() => {
          set(key, false);
          show(t.activity.hideFailed, { label: t.tryAgain, run: () => { go(g); } });
        });
      };
      show(t.activity.hidden, { label: t.undo, run: () => { set(key, false); } }, { onExpire: commit });
    };
    return go;
  }, [botId, client, link, show]);
  return { shown, hide };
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

export function useActions(sid: string | undefined): ReadState & { rows: ActionRow[]; loaded: boolean } {
  const q = useCoreQuery(qk.actionList(sid ?? ""), (link) => link.call("action.list", { session_id: sid ?? "", limit: 30 }), { when: !!sid });
  const rows: ActionRow[] = useMemo(() => [...(q.data?.actions ?? [])].sort((a, b) => b.created_at - a.created_at), [q.data]);
  return { rows, loaded: q.data !== undefined, ...readState(q) };
}

/** A Cancel in flight per row, so a second press sends nothing. */
function useBusyIds(): { busy: ReadonlySet<string>; start: (id: string) => boolean; end: (id: string) => void } {
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  const live = useRef(new Set<string>());
  const start = useCallback((id: string) => {
    if (live.current.has(id)) return false;
    live.current.add(id);
    setBusy(new Set(live.current));
    return true;
  }, []);
  const end = useCallback((id: string) => {
    live.current.delete(id);
    setBusy(new Set(live.current));
  }, []);
  return { busy, start, end };
}

/** Cancels an action. The list is read again either way; a refusal says what it means. */
export function useCancelAction(): { cancel: (id: string) => void; busy: ReadonlySet<string> } {
  const { link } = useServices();
  const client = useQueryClient();
  const { show } = useToasts();
  const { busy, start, end } = useBusyIds();
  const cancel = useCallback((id: string) => {
    if (!link || !start(id)) return;
    link.call("action.cancel", { action_id: id }).catch((e: unknown) => {
      const code = codeOf(e);
      show(code === "termination_unconfirmed" ? t.activity.stopAsked : code === "stale" || code === "not_found" ? t.activity.alreadyEnded : t.activity.cancelFailed);
    }).finally(() => {
      end(id);
      void client.invalidateQueries({ queryKey: qk.actions() });
    });
  }, [client, link, show, start, end]);
  return { cancel, busy };
}

// ------------------------------------------------------------------ tasks and holds

const OPTIMISTIC = "pending:";
/** Still waiting for Core to give it an id: it can't be edited, removed or cancelled yet. */
export const isPending = (id: string): boolean => id.startsWith(OPTIMISTIC);

/** This bot's tasks (its own, or run in its chat), newest first; read again while `shown`. */
export function useBotTasks(botId: string, sid: string | undefined, shown: boolean): ReadState & { rows: TaskRow[]; loaded: boolean } {
  const q = useCoreQuery(qk.tasks(), (link) => link.call("task.list", { limit: TASKS_LIMIT }), shown ? { refetchInterval: TASKS_POLL_MS } : {});
  const fresh = usePanelLocal((s) => s.fresh);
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
    const store = localOf(client);
    const now = store.getState().fresh;
    if (now.some((w) => listed.has(w.id))) store.setState({ fresh: now.filter((w) => !listed.has(w.id)) });
  }, [q.data, fresh, client]);
  return { rows, loaded: q.data !== undefined || fresh.length > 0, ...readState(q) };
}

/**
 * Gives the bot a task, now or from `notBefore`: shown at once with Undo (which cancels it), gone
 * again with Try again if Core refuses. A retry of one give reuses its idempotency key.
 */
export function useQueueTask(botId: string, name: string): (text: string, notBefore?: number) => void {
  const { link } = useServices();
  const client = useQueryClient();
  const { show } = useToasts();
  return useMemo(() => {
    const store = localOf(client);
    const fresh = (f: (rows: readonly TaskRow[]) => TaskRow[]) => { store.setState({ fresh: f(store.getState().fresh) }); };
    const give = (prompt: string, notBefore: number | undefined, key: string) => {
      if (!link) return;
      const title = prompt.slice(0, 60);
      const spec = notBefore === undefined ? {} : { not_before: notBefore };
      const now = stamp();
      const temp: TaskRow = { id: `${OPTIMISTIC}${key}`, title, prompt, status: "pending", owner_agent: botId, session_id: "", spec, created: now };
      fresh((rows) => [temp, ...rows]);
      link.call("task.create", { title, prompt, owner_agent: botId, idempotency_key: key, ...(notBefore === undefined ? {} : { spec }) }).then(
        // Core's own row replaces the stand-in until its list has it; the Tasks tab's poll reads it.
        (r) => {
          fresh((rows) => rows.map((w) => (w.id === temp.id ? { ...w, ...r.task, created: w.created } : w)));
          show(t.tasks.given(name), {
            label: t.undo,
            run: () => {
              fresh((rows) => rows.filter((w) => w.id !== r.id));
              link.call("task.cancel", { id: r.id }).then(
                () => client.invalidateQueries({ queryKey: qk.tasks() }),
                () => { show(t.tasks.cancelFailed); },
              );
            },
          });
        },
        (e: unknown) => {
          fresh((rows) => rows.filter((w) => w.id !== temp.id));
          show(coreWords(e, t.tasks.failed), { label: t.tryAgain, run: () => { give(prompt, notBefore, key); } });
        },
      );
    };
    return (text: string, notBefore?: number) => {
      const prompt = text.trim();
      if (prompt) give(prompt, notBefore, crypto.randomUUID());
    };
  }, [botId, name, client, link, show]);
}

export function useCancelTask(): { cancel: (id: string) => void; busy: ReadonlySet<string> } {
  const { link } = useServices();
  const client = useQueryClient();
  const { show } = useToasts();
  const { busy, start, end } = useBusyIds();
  const cancel = useCallback((id: string) => {
    if (!link || isPending(id) || !start(id)) return;
    link.call("task.cancel", { id }).catch(() => { show(t.tasks.cancelFailed); }).finally(() => {
      end(id);
      void client.invalidateQueries({ queryKey: qk.tasks() });
    });
  }, [client, link, show, start, end]);
  return { cancel, busy };
}

/** The bot's holds that haven't run out (as of the last read); read again while `shown`. */
export function useHolds(botId: string, shown: boolean): HoldRow[] {
  const q = useCoreQuery(qk.holds(botId), (link) => link.call("ledger.list", { target: botId }), shown ? { refetchInterval: TASKS_POLL_MS } : {});
  const at = q.dataUpdatedAt;
  return useMemo(() => (q.data?.holds ?? []).filter((h) => h.until <= 0 || h.until > at), [q.data, at]);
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

/** The phone gets no `memory.changed` or `workspace.changed`: its reads start fresh on every open. */
function usePhone(): boolean {
  return useServices().link?.role === "phone";
}

export function useBotMemory(botId: string): ReadState & { rows: MemoryRow[]; loaded: boolean } {
  const phone = usePhone();
  const q = useCoreQuery(qk.botMemory(botId), (link) => link.call("memory.list", { owner: botId, limit: 200 }), phone ? { refetchOnMount: "always" } : {});
  return { rows: q.data?.memories ?? [], loaded: q.data !== undefined, ...readState(q) };
}

export interface SkillRow {
  name: string;
  description: string;
}

export function useSkillRows(): ReadState & { rows: SkillRow[]; loaded: boolean } {
  const q = useCoreQuery(qk.skills(), (link) => link.call("skills.list", {}));
  const rows = useMemo(
    () => (q.data?.skills ?? []).map((s) => {
      const o = s as Record<string, unknown>;
      return { name: typeof o.name === "string" ? o.name : "", description: typeof o.description === "string" ? o.description : "" };
    }).filter((s) => s.name),
    [q.data],
  );
  return { rows, loaded: q.data !== undefined, ...readState(q) };
}

/**
 * Starts a message to Cindro and goes to its chat (the Library's "Ask Cindro" actions). From the
 * `?panel` sheet (`inSheet`) the move replaces the sheet's entry, so Back never opens it again
 * (ARCHITECTURE 5.3). Not ready until Cindro's chat is known.
 */
export function useAskCindro(inSheet: boolean): { ready: boolean; ask: (text: string) => void } {
  const exec = useChatSession(EXEC_BOT, undefined).sid;
  const navigate = useNavigate();
  return {
    ready: !!exec,
    ask: (text) => {
      if (!exec) return;
      prefillDraft(exec, text);
      void navigate({ to: "/team/$botId", params: { botId: EXEC_BOT }, replace: inSheet });
    },
  };
}

// ------------------------------------------------------------------ notes

type NoteList = { notes: Note[] };

/** Core's notes with what is waiting on Core laid over them, newest first. */
export function useNotes(): ReadState & { rows: Note[]; loaded: boolean } {
  const q = useCoreQuery(qk.notes(), (link) => link.call("notes.list", {}));
  const removing = usePanelLocal((s) => s.removing);
  const saving = usePanelLocal((s) => s.saving);
  const rows = useMemo(() => {
    const over = Object.values(saving);
    const base = (q.data?.notes ?? []).filter((n) => !(n.id in removing) && !(n.id in saving));
    return [...over, ...base].sort((a, b) => b.updated - a.updated);
  }, [q.data, removing, saving]);
  return { rows, loaded: q.data !== undefined, ...readState(q) };
}

/** The note editor's draft: kept while the app runs, so a refused save comes back to it. */
export function useNoteDraft(): [NoteDraft | undefined, (d: NoteDraft | undefined) => void] {
  const client = useQueryClient();
  const draft = usePanelLocal((s) => s.draft);
  const set = useCallback((d: NoteDraft | undefined) => { localOf(client).setState({ draft: d }); }, [client]);
  return [draft, set];
}

export interface NoteActions {
  save: (draft: NoteDraft) => void;
  remove: (note: Note) => void;
}

/**
 * Notes change at once (BRIEF §4). A save shows with Undo; a refusal takes back only that note
 * and opens the editor again with what was typed. A remove waits for its Undo to run out.
 */
export function useNoteActions(): NoteActions {
  const { link } = useServices();
  const client = useQueryClient();
  const { show } = useToasts();
  return useMemo(() => {
    const store = localOf(client);
    const setSaving = (id: string, note: Note | undefined) => {
      const s = store.getState().saving;
      store.setState({ saving: note ? { ...s, [id]: note } : without(s, id) });
    };
    const setRemoving = (note: Note, on: boolean) => {
      const s = store.getState().removing;
      store.setState({ removing: on ? { ...s, [note.id]: note } : without(s, note.id) });
    };
    /** Puts the confirmed note in the cache, so nothing flickers before the list is read again. */
    const settle = async (change: (notes: Note[]) => Note[]) => {
      await client.cancelQueries({ queryKey: qk.notes() });
      client.setQueryData<NoteList>(qk.notes(), (b) => b && { ...b, notes: change(b.notes) });
    };
    const removeNow = (note: Note) => {
      if (!link) return;
      setRemoving(note, true);
      link.call("notes.remove", { id: note.id }).then(
        async () => {
          await settle((ns) => ns.filter((n) => n.id !== note.id));
          setRemoving(note, false);
          void client.invalidateQueries({ queryKey: qk.notes() });
        },
        (e: unknown) => {
          setRemoving(note, false);
          // Gone already (another app removed it): what the user wanted.
          if (codeOf(e) === "not_found") void client.invalidateQueries({ queryKey: qk.notes() });
          else show(t.library.removeFailed, { label: t.tryAgain, run: () => { removeNow(note); } });
        },
      );
    };
    const put = (draft: NoteDraft, undoable: boolean) => {
      if (!link) return;
      const before = draft.id ? client.getQueryData<NoteList>(qk.notes())?.notes.find((n) => n.id === draft.id) : undefined;
      const id = draft.id ?? `${OPTIMISTIC}${crypto.randomUUID()}`;
      const shown: Note = { id, title: draft.title, body: draft.body, updated: stamp() };
      setSaving(id, shown);
      const params = draft.id ? { id: draft.id, title: draft.title, body: draft.body } : { title: draft.title, body: draft.body };
      link.call("notes.put", params).then(
        async (r) => {
          const saved = { ...shown, id: r.id };
          await settle((ns) => [saved, ...ns.filter((n) => n.id !== r.id)]);
          setSaving(id, undefined);
          void client.invalidateQueries({ queryKey: qk.notes() });
          if (!undoable) return;
          show(t.library.saved(draft.title), {
            label: t.undo,
            run: () => {
              if (before) put({ id: before.id, title: before.title, body: before.body }, false);
              else removeNow(saved);
            },
          });
        },
        (e: unknown) => {
          setSaving(id, undefined);
          show(coreWords(e, t.library.noteFailed));
          if (!store.getState().draft) store.setState({ draft });
        },
      );
    };
    const remove = (note: Note) => {
      if (!link || isPending(note.id)) return;
      setRemoving(note, true);
      show(t.library.removed(note.title), { label: t.undo, run: () => { setRemoving(note, false); } }, { onExpire: () => { removeNow(note); } });
    };
    return { save: (d: NoteDraft) => { put(d, true); }, remove };
  }, [client, link, show]);
}

// ------------------------------------------------------------------ files

export interface FileEntry {
  name: string;
  /** Relative to the folder's root. */
  path: string;
  folder: boolean;
  size: number;
}

export interface FilesView extends ReadState {
  /** Core has said what is here. */
  loaded: boolean;
  /** The bot has no folder Core can show. */
  none: boolean;
  /** The folder's own name (the breadcrumb's first step). */
  rootName: string;
  dir: string;
  open: (dir: string) => void;
  entries: FileEntry[];
  /** Every file whose path matches (the desktop has the whole tree); the phone has what is loaded. */
  find: (q: string) => FileEntry[];
  /** Search covers the whole folder (the desktop), not only what is loaded (the phone). */
  searchesAll: boolean;
  /** Core listed only part of the folder (past 5000 files). */
  truncated: boolean;
  /** This device gets the folder by sync, not from Core's list. */
  synced: boolean;
  hasMore: boolean;
  loadMore: () => void;
  canUpload: boolean;
  /** An upload is on its way. */
  uploading: boolean;
  limit: number;
  download: (e: FileEntry) => void;
  upload: (file: File) => void;
}

const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);
const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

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

/** Every file in a flat manifest whose path holds `q` (any case), by path. */
export function findIn(files: readonly ManifestFile[], q: string): FileEntry[] {
  const needle = q.trim().toLowerCase();
  if (!needle) return [];
  return files
    .filter((f) => f.path.toLowerCase().includes(needle))
    .map((f) => ({ name: baseName(f.path), path: f.path, folder: false, size: f.size }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

export async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

const readFile = (file: File): Promise<Uint8Array<ArrayBuffer>> =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => { resolve(new Uint8Array(r.result as ArrayBuffer)); };
    r.onerror = () => { reject(r.error ?? new Error("read failed")); };
    r.readAsArrayBuffer(file);
  });

/** One bot's files, on whichever channel this app speaks. */
export function useFiles(botId: string): FilesView {
  const phone = usePhone();
  const desktop = useDesktopFiles(botId, !phone);
  const mobile = useMobileFiles(botId, phone);
  return phone ? mobile : desktop;
}

function useFileHelpers(limit: number) {
  const { show } = useToasts();
  const [uploading, setUploading] = useState(false);
  const busy = useRef(false);
  /** Reads, checks against Core's sha256, then saves; any failure is a toast, never a file. */
  const fetchAndSave = useCallback((read: () => Promise<{ data_b64: string; sha256: string }>, name: string) => {
    read()
      .then(async (r) => {
        const bytes = b64ToBytes(r.data_b64);
        if ((await sha256Hex(bytes)) !== r.sha256) {
          show(t.library.changed);
          return;
        }
        saveBytes(bytes, name);
      })
      .catch(() => { show(t.library.downloadFailed); });
  }, [show]);
  /** Too big is refused before anything else (even while the folder loads); one upload at a time. */
  const send = useCallback((file: File, write: (data: string) => Promise<unknown>, done: () => void) => {
    if (file.size > limit) {
      show(t.library.tooBig(limit));
      return;
    }
    if (busy.current) return;
    busy.current = true;
    setUploading(true);
    readFile(file)
      .then((bytes) => write(bytesToB64(bytes)))
      .then(done, (e: unknown) => {
        const code = codeOf(e);
        show(code === "conflict" ? t.library.exists : code === "too_large" ? t.library.tooBig(limit) : t.library.uploadFailed);
      })
      .finally(() => {
        busy.current = false;
        setUploading(false);
      });
  }, [limit, show]);
  return { fetchAndSave, send, uploading };
}

function useDesktopFiles(botId: string, on: boolean): FilesView {
  const { link } = useServices();
  const client = useQueryClient();
  const [dir, setDir] = useState("");
  const help = useFileHelpers(UPLOAD_LIMIT.desktop);
  const roots = useCoreQuery(qk.workspaceRoots(botId), (l) => l.call("workspace.list", { bot: botId }), { when: on });
  const root = roots.data?.roots.find((r) => r.owner === botId);
  const manifest = useCoreQuery(qk.workspaceManifest(botId), (l) => l.call("workspace.manifest", { bot: botId }), { when: on && !!root });
  const files = useMemo(() => manifest.data?.files ?? [], [manifest.data]);
  const entries = useMemo(() => childrenOf(files, dir), [files, dir]);
  const failed = roots.isError ? readState(roots) : readState(manifest);
  return {
    ...failed,
    loading: (roots.isPending && roots.isFetching) || (manifest.isPending && manifest.isFetching),
    failed: roots.isError || manifest.isError,
    loaded: roots.data !== undefined && (!root || manifest.data !== undefined),
    none: roots.data !== undefined && !root,
    rootName: root?.name ?? "",
    dir,
    open: setDir,
    entries,
    find: (q) => findIn(files, q),
    searchesAll: true,
    truncated: manifest.data?.truncated === true && manifest.data.transport !== "syncthing",
    synced: manifest.data?.transport === "syncthing",
    hasMore: false,
    loadMore: () => undefined,
    canUpload: !!root && root.owner_access !== "read",
    uploading: help.uploading,
    limit: UPLOAD_LIMIT.desktop,
    download: (e) => {
      if (link) help.fetchAndSave(() => link.call("workspace.read", { bot: botId, path: e.path }), e.name);
    },
    upload: (file) => {
      // An empty base_sha is create-only: a file already there is Core's `conflict`.
      help.send(
        file,
        (data) => (link ? link.call("workspace.write", { bot: botId, path: join(dir, file.name), data_b64: data, base_sha: "" }) : Promise.reject(new Error("no link"))),
        () => { void client.invalidateQueries({ queryKey: qk.workspaceManifest(botId) }); },
      );
    },
  };
}

function useMobileFiles(botId: string, on: boolean): FilesView {
  const { link } = useServices();
  const { state } = useConnection();
  const client = useQueryClient();
  const [dir, setDir] = useState("");
  const help = useFileHelpers(UPLOAD_LIMIT.phone);
  const roots = useCoreQuery(qk.mobileRoots(), (l) => l.call("workspace.mobile.roots", {}), { when: on, refetchOnMount: "always" });
  const root = roots.data?.roots.find((r) => r.owner === botId);
  const pages = useInfiniteQuery({
    queryKey: qk.mobileEntries(root?.id ?? "", dir),
    queryFn: ({ pageParam }) => {
      if (!link || !root) throw new Error("no link");
      return link.call("workspace.mobile.entries", { root_id: root.id, directory: dir, after: pageParam });
    },
    initialPageParam: "",
    getNextPageParam: (last) => last.next || undefined,
    enabled: on && !!link && !!root && state === "connected",
    refetchOnMount: "always",
  });
  const entries = useMemo(
    () => (pages.data?.pages ?? []).flatMap((p) => p.entries.map((e) => ({ name: e.name, path: join(dir, e.name), folder: e.directory, size: e.size }))),
    [pages.data, dir],
  );
  const failed = roots.isError ? readState(roots) : readState(pages);
  return {
    ...failed,
    loading: (roots.isPending && roots.isFetching) || (pages.isPending && pages.isFetching),
    failed: roots.isError || pages.isError,
    loaded: roots.data !== undefined && (!root || pages.data !== undefined),
    none: roots.data !== undefined && !root,
    rootName: root?.name ?? "",
    dir,
    open: setDir,
    entries,
    find: (q) => {
      const needle = q.trim().toLowerCase();
      return needle ? entries.filter((e) => !e.folder && e.name.toLowerCase().includes(needle)) : [];
    },
    searchesAll: false,
    truncated: false,
    synced: false,
    hasMore: pages.hasNextPage,
    loadMore: () => { void pages.fetchNextPage(); },
    canUpload: root?.can_upload === true,
    uploading: help.uploading,
    limit: UPLOAD_LIMIT.phone,
    download: (e) => {
      if (link && root) help.fetchAndSave(() => link.call("workspace.mobile.read", { root_id: root.id, path: e.path }), e.name);
    },
    upload: (file) => {
      help.send(
        file,
        (data) => (link && root ? link.call("workspace.mobile.upload", { root_id: root.id, directory: dir, name: file.name, data_b64: data }) : Promise.reject(new Error("no link"))),
        () => { if (root) void client.invalidateQueries({ queryKey: qk.mobileEntries(root.id, dir) }); },
      );
    },
  };
}

/** A time from now in a few words: "3:00 PM" today, else "Tue 9:00 AM". */
export function whenWords(at: number, now: number): string {
  const d = new Date(at);
  const sameDay = new Date(now).toDateString() === d.toDateString();
  return d.toLocaleString([], sameDay ? { hour: "numeric", minute: "2-digit" } : { weekday: "short", hour: "numeric", minute: "2-digit" });
}
