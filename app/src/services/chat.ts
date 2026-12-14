/**
 * The chat thread's data (S04): which session a bot's chat is, its history pages fed into the
 * store, the session watched so Core streams its events here, Stop, reply chips through the
 * outbox, the Simple/Detailed choice for this screen, "Caught up · N new" after a resume replay,
 * and the files and images a thread shows.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { pages } from "../copy/strings";
import { qk } from "../query/keys";
import { allItems, historyParams, visible } from "../screens/chat/thread";
import { happeningItems } from "../screens/home/model";
import { wait } from "../design/motion";
import { sharedClock } from "../store/clock";
import type { AppStore, Row, SessionView } from "../store/ingest";
import type { CoreLink } from "../protocol/link/CoreLink";
import type { StoreApi } from "zustand/vanilla";
import type { DetailLevel } from "../store/view";
import { useCoreQuery } from "./coreQuery";
import { useAppData, useConnection, useServices, useToasts } from "./services";

type Prefs = Record<string, unknown> & { detail?: unknown; screens?: unknown };

const NO_ROWS: Row[] = [];

/**
 * The session a chat page shows: the one in the URL, else the bot's one chat. `bots.standing`
 * is asked only when the URL names none (Core creates the standing chat when it is missing).
 * `failed` says Core refused it (an unknown bot), with `retry`.
 */
export function useChatSession(botId: string, sessionId: string | undefined): { sid: string | undefined; failed: boolean; retry: () => void } {
  const standing = useCoreQuery(qk.standing(botId), (link) => link.call("bots.standing", { id: botId }), { when: sessionId === undefined });
  const { refetch } = standing;
  const retry = useCallback(() => { void refetch(); }, [refetch]);
  return { sid: sessionId ?? standing.data?.session_id, failed: sessionId === undefined && standing.isError, retry };
}

/** The session's slice of the store (rows, turn state, model, offers). */
export function useSession(sid: string | undefined): SessionView | undefined {
  return useAppData((d) => (sid ? d.sessions[sid] : undefined));
}

export const sessionRows = (s: SessionView | undefined): Row[] => s?.rows ?? NO_ROWS;

/**
 * The chat's latest page (`historyParams`: compact, 60 rows, capped fields), fed into the store.
 * The one fetcher for `qk.history`: the chat and S03's Team prefetch share it, so a warmed page
 * is the same windowed page the chat would ask for, never the whole raw log.
 */
export function fetchHistoryPage(link: CoreLink, app: StoreApi<AppStore>, sid: string) {
  const params = historyParams(sid);
  return link.call("session.history", params).then((r) => {
    app.getState().applyResult("session.history", params, r);
    return r;
  });
}

/**
 * The seq a history page is complete up to: Core's `last_seq` when it sends one (a compact page
 * folds thinking runs and leaves out usage, so its newest row can be older), else its newest row.
 */
function pageLastSeq(page: unknown): number {
  const r = page as { last_seq?: unknown; events?: unknown } | null;
  if (typeof r?.last_seq === "number") return r.last_seq;
  const rows = Array.isArray(r?.events) ? (r.events as { seq?: unknown }[]) : [];
  return rows.reduce((m, e) => (typeof e.seq === "number" && e.seq > m ? e.seq : m), -1);
}

/**
 * Loads the latest page into the store and watches the session, so Core pushes its events and
 * a reconnect resumes it from the last seq seen.
 */
export function useThreadFeed(sid: string | undefined): { loaded: boolean; reload: () => void; loadOlder: () => void; loadingOlder: boolean } {
  const { link, app } = useServices();
  const page = useCoreQuery(sid ? qk.history(sid) : ["history", ""], (l) => fetchHistoryPage(l, app, sid ?? ""), { when: !!sid });
  // A page from cache (another mount) still reaches the store; ingest drops what it already has.
  const data = page.data;
  useEffect(() => {
    if (sid && data) app.getState().applyResult("session.history", historyParams(sid), data);
  }, [app, sid, data]);

  // Watched at once; watched again from the page's own last_seq (-1 for an empty chat), so Core
  // replays whatever landed between the page and the watch, even when a later event already
  // came live, and a reconnect resumes from there (F06 counts a resume's replay for "Caught up").
  const pageLast = data === undefined ? undefined : pageLastSeq(data);
  useEffect(() => {
    if (!link || !sid) return undefined;
    return link.watchSessions([sid], pageLast === undefined ? undefined : { [sid]: pageLast });
  }, [link, sid, pageLast]);
  const loaded = data !== undefined;

  const older = useMutation({
    mutationFn: async (before: number) => {
      if (!link || !sid) return;
      const params = historyParams(sid, before);
      const r = await link.call("session.history", params);
      app.getState().applyResult("session.history", params, r);
    },
  });
  const oldest = useAppData((d) => (sid ? d.sessions[sid]?.oldestSeq : undefined));
  const loadOlder = useCallback(() => {
    if (oldest !== undefined && !older.isPending) older.mutate(oldest);
  }, [oldest, older]);
  const { refetch } = page;
  const reload = useCallback(() => { void refetch(); }, [refetch]);
  return { loaded, reload, loadOlder, loadingOlder: older.isPending };
}

/**
 * Stops the session's turn. Once Core takes it the turn reads "Stopping…" until Core's
 * final{cancelled:true} lands as "Stopped". A refusal says so, with Try again.
 */
export function useStopTurn(sid: string | undefined): () => void {
  const { link, app } = useServices();
  const { show } = useToasts();
  return useCallback(() => {
    if (!link || !sid) return;
    const params = { session_id: sid };
    const attempt = () => {
      link.call("session.cancel", params).then(
        (r) => { app.getState().applyResult("session.cancel", params, r); },
        () => { show(pages.chat.stopFailed, { label: pages.chat.tryAgain, run: attempt }); },
      );
    };
    attempt();
  }, [link, app, sid, show]);
}

/**
 * Sends text through F06's outbox (queued while offline). `onRefused` runs when Core refuses it
 * for good; the toast's Try again sends the waiting item again.
 */
export function useSendText(sid: string | undefined, onRefused?: () => void): (text: string) => void {
  const { link } = useServices();
  const { show } = useToasts();
  return useCallback((text: string) => {
    if (!link || !sid) return;
    link.send({ session_id: sid, text }).catch(() => {
      onRefused?.();
      const waiting = link.outbox().find((i) => i.failed && i.session_id === sid && i.text === text);
      show(pages.chat.sendFailed, waiting ? { label: pages.chat.tryAgain, run: () => { void link.retrySend(waiting.request_id); } } : undefined);
    });
  }, [link, sid, show, onRefused]);
}

const LEVELS: ReadonlySet<string> = new Set(["simple", "detailed"]);
const level = (v: unknown): DetailLevel | undefined => (typeof v === "string" && LEVELS.has(v) ? (v as DetailLevel) : undefined);

/**
 * This screen's detail level: its own override (`screens.chat`), else the global `detail`.
 * `ready` is false until Core's prefs are in: saving before then would send a partial prefs.
 */
export function useDetail(screen: string): [DetailLevel, (next: DetailLevel) => void, boolean] {
  const { link } = useServices();
  const client = useQueryClient();
  const q = useCoreQuery(qk.prefs(), (l) => l.call("ui.prefs.get", {}));
  const prefs = q.data as Prefs | undefined;
  const screens = prefs?.screens && typeof prefs.screens === "object" ? (prefs.screens as Record<string, unknown>) : {};
  const current = level(screens[screen]) ?? level(prefs?.detail) ?? "simple";
  const set = useMutation({
    mutationFn: async (next: DetailLevel) => {
      if (!link) throw new Error("no link");
      return link.call("ui.prefs.set", { screens: { [screen]: next } });
    },
    onMutate: async (next) => {
      await client.cancelQueries({ queryKey: qk.prefs() });
      const before = client.getQueryData<Prefs>(qk.prefs());
      client.setQueryData<Prefs>(qk.prefs(), (p) => {
        const old = p?.screens && typeof p.screens === "object" ? (p.screens as Record<string, unknown>) : {};
        return { ...p, screens: { ...old, [screen]: next } };
      });
      return { before };
    },
    onError: (_e, _next, ctx) => {
      // Back to what Core had; with nothing cached before, drop the guess and ask Core again.
      if (ctx?.before === undefined) void client.invalidateQueries({ queryKey: qk.prefs() });
      else client.setQueryData(qk.prefs(), ctx.before);
    },
    onSuccess: (r) => { client.setQueryData(qk.prefs(), r); },
  });
  const { mutate } = set;
  return [current, useCallback((next: DetailLevel) => { if (prefs !== undefined) mutate(next); }, [mutate, prefs]), prefs !== undefined];
}

/**
 * "Caught up · N new": the messages a reconnect's resume replay brought in. F06's link counts the
 * new events it replayed (`session.replayed{count}`, resume.ts ReplayCounter); those are the
 * newest `count` rows, and the messages among them are the news.
 */
export function useCaughtUp(sid: string | undefined, detail: DetailLevel = "simple"): { count: number; firstSeq: number | undefined; dismiss: () => void } {
  const { link, app } = useServices();
  const [news, setNews] = useState<{ count: number; firstSeq: number | undefined }>({ count: 0, firstSeq: undefined });
  useEffect(() => {
    if (!link || !sid) return undefined;
    return link.onEvent((e) => {
      if (e.event !== "session.replayed") return;
      const d = e.data as Record<string, unknown> | undefined;
      const n = typeof d?.count === "number" ? d.count : 0;
      if (d?.session_id !== sid || n <= 0) return;
      const rows = app.getState().data.sessions[sid]?.rows ?? [];
      // Only what this level shows is news (an aside is Detailed only).
      const fresh = allItems(rows.slice(-n)).filter((i) => i.type === "message" && visible(i, detail));
      if (fresh.length > 0) setNews({ count: fresh.length, firstSeq: fresh[0]?.seq });
    });
  }, [link, app, sid, detail]);
  const dismiss = useCallback(() => { setNews({ count: 0, firstSeq: undefined }); }, []);
  return { ...news, dismiss };
}

/** Now, every frame while `live` (the thinking counter); 0 otherwise. */
export function useLiveNow(live: boolean): number {
  const subscribe = useCallback((changed: () => void) => (live ? sharedClock().subscribe(changed) : () => undefined), [live]);
  const second = useSyncExternalStore(subscribe, () => (live ? Math.floor(sharedClock().now() / 1000) : 0), () => 0);
  return live ? Math.max(sharedClock().now(), second * 1000) : 0;
}

export interface TodayCounts {
  needsYou: number;
  running: number;
}

/** The running work for the executive's Today strip. */
export function useRunningCount(): number {
  const jobs = useAppData((d) => d.jobs);
  return useMemo(() => happeningItems(jobs).filter((j) => j.state !== "queued").length, [jobs]);
}

const b64Bytes = (b64: string): Uint8Array<ArrayBuffer> => {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

/** Saves a file Core offered: file.get, then a browser download. (A07 adds the native save.) */
export function useSaveFile(sid: string | undefined): (fileId: string, name: string) => void {
  const { link } = useServices();
  const { show } = useToasts();
  return useCallback((fileId: string, name: string) => {
    if (!link) return;
    const params = sid ? { file_id: fileId, session_id: sid } : { file_id: fileId };
    const attempt = () => link.call("file.get", params).then(
      (r) => {
        const url = URL.createObjectURL(new Blob([b64Bytes(r.b64)], { type: r.mime ?? "application/octet-stream" }));
        const a = document.createElement("a");
        a.href = url;
        a.download = r.name ?? name;
        // In the document while clicked, and the URL kept a while: some engines start the
        // download only after the click returns, and drop it when the URL is already gone.
        a.hidden = true;
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => { URL.revokeObjectURL(url); }, wait("downloadRevoke"));
      },
      () => { show(pages.chat.saveFailed, { label: pages.chat.tryAgain, run: () => { void attempt(); } }); },
    );
    void attempt();
  }, [link, sid, show]);
}

/** An image attachment as a data URL (attachment.get), or undefined while loading or unavailable. */
export function useAttachmentImage(sid: string | undefined, fileId: string, isImage: boolean): string | undefined {
  const { link } = useServices();
  const { state } = useConnection();
  const q = useQuery({
    queryKey: qk.attachment(sid ?? "", fileId),
    queryFn: async () => {
      if (!link || !sid) throw new Error("no link");
      const r = await link.call("attachment.get", { file_id: fileId, session_id: sid });
      return `data:${r.mime ?? "image/png"};base64,${r.b64}`;
    },
    enabled: isImage && !!link && !!sid && state === "connected",
    retry: false,
    staleTime: Infinity,
  });
  return q.data;
}

const TODAY_KEY = "cindro.chat.todayCollapsed";
const readCollapsed = () => {
  try { return localStorage.getItem(TODAY_KEY) === "1"; } catch { return false; }
};

/** Whether the Today strip is folded; remembered on this device. */
export function useTodayCollapsed(): [boolean, () => void] {
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const toggle = useCallback(() => {
    setCollapsed((c) => {
      try { localStorage.setItem(TODAY_KEY, c ? "0" : "1"); } catch { /* storage refused: not remembered */ }
      return !c;
    });
  }, []);
  return [collapsed, toggle];
}
