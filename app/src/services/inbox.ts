/**
 * The Inbox's data (S09, PLAN S09 build notes). Needs you comes from the store (live approvals and
 * questions); Updates and Messages are Core queries that Core's events read again (`notify.event`,
 * `proactive.changed`, `inbox.message`); reviews have no event, so they are read again while shown.
 * Every act shows at once and comes back with Core's words if Core refuses (DESIGN §8.1).
 * Captures live in this app only (Core has no capture store): each is sent to a bot's chat.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { inbox as t } from "../copy/strings";
import type { InboxMessage, ItemAction, Notification, ProactiveItem, Proposal, RecentCall } from "../protocol/contractA/methods/inbox";
import { CoreError } from "../protocol/contractA/errors";
import { ms } from "../design/motion";
import { qk } from "../query/keys";
import type { AppSearch } from "../routes/search";
import type { BotRow } from "../screens/bots/model";
import { EXEC_BOT } from "../store/selectors/activity";
import { approvalLive } from "../store/ingest";
import { useBotRows } from "./bots";
import { useCoreQuery } from "./coreQuery";
import { useMinuteNow } from "./home";
import { prepareImage } from "./images";
import { useAppData, useServices, useToasts } from "./services";

const REVIEWS_POLL_MS = 30_000;
const NOTIFY_LIMIT = 100;

/** Core's words for a refusal, else ours. */
const why = (e: unknown) => (e instanceof CoreError && e.message ? e.message : t.failed);

/**
 * A list as a segment shows it: loaded once Core answered (or can't: an older Core without the
 * method counts as empty), and the error to say otherwise, with its retry.
 */
export interface ListState {
  loaded: boolean;
  /** Core's words when the read failed for a reason other than an older Core. */
  error: string | undefined;
  retry: () => void;
}

const listState = (q: { data: unknown; isError: boolean; error: unknown; refetch: () => unknown }): ListState => {
  const older = q.error instanceof CoreError && q.error.code === "unknown_method";
  return {
    loaded: q.data !== undefined || q.isError,
    error: q.isError && !older ? (q.error instanceof Error && q.error.message ? q.error.message : t.failed) : undefined,
    retry: () => { void q.refetch(); },
  };
};

/** The first of several lists' errors, and one retry for them all. */
export const allLists = (...lists: ListState[]): ListState => ({
  loaded: lists.every((l) => l.loaded),
  error: lists.find((l) => l.error !== undefined)?.error,
  retry: () => { for (const l of lists) if (l.error !== undefined) l.retry(); },
});

/** The bots by id, for faces and names. */
export function useBotsById(): ReadonlyMap<string, BotRow> {
  const rows = useBotRows();
  return useMemo(() => new Map((rows ?? []).map((r) => [r.id, r])), [rows]);
}

/** A bot's name: from the bots list, else the name the store learned at connect, else its id. */
export function useBotName(): (id: string) => string {
  const bots = useBotsById();
  const names = useAppData((d) => d.botNames);
  return useCallback((id: string) => bots.get(id)?.name ?? names[id] ?? id, [bots, names]);
}

const WEEK_MIN = 7 * 24 * 60;

/** "now", "5 min", "3 h", "2 d" since `at`; a date after a week. */
export const agoWords = (at: number, now: number): string => {
  const mins = Math.max(0, Math.floor((now - at) / 60_000));
  return mins < WEEK_MIN ? t.ago(mins) : new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
};

// ------------------------------------------------------------------ Needs you

export interface WaitRow {
  key: string;
  kind: "approval" | "question";
  id: string;
  botId: string;
  /** The chat it came from ("" for an ask with no chat). */
  sessionId: string;
  text: string;
  at: number;
}

/** When Core says it was asked (ms), else when this app first saw it. */
const askedAt = (created: unknown, seenAt: number): number => (typeof created === "number" && created > 0 ? created : seenAt);

/** Live approvals and questions, newest first; an ask with no chat belongs to the executive. */
export function useWaiting(): WaitRow[] {
  const approvals = useAppData((d) => d.approvals);
  const questions = useAppData((d) => d.questions);
  const sessionBots = useAppData((d) => d.sessionBots);
  const now = useMinuteNow();
  return useMemo(() => {
    const bot = (sid: string, given?: unknown) => (typeof given === "string" && given ? given : sessionBots[sid] ?? EXEC_BOT);
    const rows: WaitRow[] = [];
    for (const a of Object.values(approvals)) {
      if (!approvalLive(a, now)) continue;
      rows.push({ key: `approval:${a.approval_id}`, kind: "approval", id: a.approval_id, botId: bot(a.session_id, a.bot_id), sessionId: a.session_id, text: a.question, at: askedAt(a.created_at, a.seenAt) });
    }
    for (const q of Object.values(questions)) {
      rows.push({ key: `question:${q.question_id}`, kind: "question", id: q.question_id, botId: bot(q.session_id, q.bot_id), sessionId: q.session_id, text: q.question, at: askedAt(q.created_at, q.seenAt) });
    }
    return rows.sort((x, y) => y.at - x.at);
  }, [approvals, questions, sessionBots, now]);
}

/** A question row goes to the chat it came from, its card marked there (#10). */
export function useOpenAsk(): (r: WaitRow) => void {
  const navigate = useNavigate();
  const bots = useBotsById();
  return useCallback((r: WaitRow) => {
    const search = { row: r.key };
    const standing = !r.sessionId || bots.get(r.botId)?.sessionId === r.sessionId;
    if (standing) void navigate({ to: "/team/$botId", params: { botId: r.botId }, search });
    else void navigate({ to: "/team/$botId/s/$sessionId", params: { botId: r.botId, sessionId: r.sessionId }, search });
  }, [navigate, bots]);
}

export interface HandledRow {
  key: string;
  botId: string;
  text: string;
  /** How it ended: "Approved", "Answered", … */
  how: string;
  at: number;
}

const startOfToday = (now: number): number => {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

/** What was handled today: approvals and questions that waited on you and are over (DESIGN §2 receipts). */
export function useHandled(): HandledRow[] {
  const resolved = useAppData((d) => d.resolved);
  const answered = useAppData((d) => d.answered);
  const sessionBots = useAppData((d) => d.sessionBots);
  const now = useMinuteNow();
  return useMemo(() => {
    const from = startOfToday(now);
    const bot = (sid: string) => sessionBots[sid] ?? EXEC_BOT;
    const rows: HandledRow[] = [];
    for (const r of Object.values(resolved)) {
      if (r.at < from || !r.question) continue;
      rows.push({ key: `handled:approval:${r.approval_id}`, botId: bot(r.session_id), text: r.question, how: (t.decisions as Record<string, string>)[r.decision] ?? t.handledWord, at: r.at });
    }
    for (const q of Object.values(answered)) {
      if (q.at < from || !q.question) continue;
      rows.push({ key: `handled:question:${q.question_id}`, botId: bot(q.session_id), text: q.question, how: q.reason === "answered" || q.reason === "" ? t.answered : t.handledWord, at: q.at });
    }
    return rows.sort((a, b) => b.at - a.at);
  }, [resolved, answered, sessionBots, now]);
}

// ------------------------------------------------------------------ Updates

/**
 * Briefs and alerts Core has sent. One still waiting for its time (`queued`) or folded into a
 * digest (`digested`, shown inside the digest) is not shown on its own.
 */
export function useNotifications(): ListState & { rows: Notification[] } {
  const q = useCoreQuery(qk.notify(), (link) => link.call("notify.list", { limit: NOTIFY_LIMIT }));
  const rows = useMemo(() => (q.data?.notifications ?? []).filter((n) => n.state === "sent" || n.state === "acked").sort((a, b) => b.created - a.created), [q.data]);
  return { rows, ...listState(q) };
}

/** Acks a notification once, when it is first opened; the cache says so at once. */
export function useAckNotification(): (n: Notification) => void {
  const { link } = useServices();
  const client = useQueryClient();
  const [acked] = useState(() => new Set<number>());
  return useCallback((n: Notification) => {
    if (!link || n.state === "acked" || acked.has(n.id)) return;
    acked.add(n.id);
    link.call("notify.ack", { id: n.id }).then(
      (r) => {
        if (r.ok === false) {
          acked.delete(n.id);
          return;
        }
        client.setQueryData<{ notifications: Notification[] }>(qk.notify(), (d) => d && { ...d, notifications: d.notifications.map((x) => (x.id === n.id ? { ...x, state: "acked" } : x)) });
      },
      () => { acked.delete(n.id); },
    );
  }, [link, acked, client]);
}

/** The ids a notification is about: a review's proposal, or the items an alert told you of. */
export const aboutIds = (n: Notification): { proposal?: number; items: number[] } => {
  const p = n.payload as Record<string, unknown>;
  const items = Array.isArray(p.item_ids) ? p.item_ids.filter((v): v is number => typeof v === "number") : [];
  return { ...(typeof p.proposal_id === "number" ? { proposal: p.proposal_id } : {}), items };
};

/** What Cindro told you about; `all` is every item Core knows (to tell which alerts they came in). */
export function useItems(): ListState & { rows: ProactiveItem[]; all: ReadonlySet<number> } {
  const q = useCoreQuery(qk.items(), (link) => link.call("proactive.items.list", {}));
  const rows = useMemo(() => (q.data?.items ?? []).filter((i) => i.state === "told").sort((a, b) => b.created - a.created), [q.data]);
  const all = useMemo(() => new Set((q.data?.items ?? []).map((i) => i.id)), [q.data]);
  return { rows, all, ...listState(q) };
}

/** A sender's name: "Dana <dana@x.com>" is Dana. */
export const senderName = (sender: string): string => {
  const name = sender.replace(/<[^>]*>/g, "").replace(/"/g, "").trim();
  return name || sender.replace(/[<>]/g, "").trim();
};

const KEEPS: ReadonlySet<ItemAction> = new Set(["important_sender"]);

/** A set of ids that hide rows (gone) or mark one coming back (rollback), with add and remove. */
function useIdSet(): [ReadonlySet<number>, (id: number) => void, (id: number) => void] {
  const [ids, setIds] = useState<ReadonlySet<number>>(() => new Set());
  const add = useCallback((id: number) => { setIds((g) => new Set(g).add(id)); }, []);
  const remove = useCallback((id: number) => { setIds((g) => { if (!g.has(id)) return g; const n = new Set(g); n.delete(id); return n; }); }, []);
  return [ids, add, remove];
}

/** What a chip's toast says while its Undo runs. */
const actWords = (action: ItemAction, who: string): string =>
  action === "important_sender" ? t.alwaysTell(who) : action === "mute_sender" ? t.muted(who) : action === "later" ? t.later : action === "done" ? t.markedDone : t.notImportant;

export interface RowActs<T> {
  /** Rows hidden while their act runs. */
  gone: ReadonlySet<number>;
  /** Rows that just came back after Core refused: they nudge once (DESIGN §7.3). */
  rollback: ReadonlySet<number>;
  act: T;
}

/**
 * An item's chip (BRIEF §4 Undo): the item goes at once ("Always tell me" keeps it), a toast says
 * so with Undo, and Core hears of it when the Undo time is over. A refusal brings it back with
 * Core's words and Try again.
 */
export function useItemAct(notes: readonly Notification[] = []): RowActs<(item: ProactiveItem, action: ItemAction) => void> {
  const { link } = useServices();
  const { show } = useToasts();
  const client = useQueryClient();
  const ack = useAckNotification();
  const [gone, hide, unhide] = useIdSet();
  const [rollback, back, settle] = useIdSet();
  const self = useRef<(item: ProactiveItem, action: ItemAction) => void>(() => undefined);
  const act = useCallback((item: ProactiveItem, action: ItemAction) => {
    if (!link) return;
    const leaves = !KEEPS.has(action);
    settle(item.id);
    if (leaves) hide(item.id);
    const who = senderName(item.sender) || item.source;
    const commit = () => {
      link.call("proactive.items.act", { id: item.id, action }).then(
        () => {
          // The alert that told you about it is handled too.
          for (const n of notes) if (aboutIds(n).items.includes(item.id)) ack(n);
          void client.invalidateQueries({ queryKey: qk.items() }).then(() => { unhide(item.id); });
        },
        (e: unknown) => {
          unhide(item.id);
          back(item.id);
          show(why(e), { label: t.tryAgain, run: () => { self.current(item, action); } });
        },
      );
    };
    const timer = setTimeout(commit, ms("undoHold"));
    show(actWords(action, who), { label: t.undo, run: () => { clearTimeout(timer); unhide(item.id); } });
  }, [link, show, client, notes, ack, hide, unhide, back, settle]);
  useEffect(() => { self.current = act; }, [act]);
  return { gone, rollback, act };
}

/** What bots want to keep, waiting for your OK: read on open, on `proactive.changed` and while shown. */
export function useReviews(): ListState & { rows: Proposal[] } {
  const q = useCoreQuery(qk.reviews(), (link) => link.call("review.list", { state: "pending" }), { refetchInterval: REVIEWS_POLL_MS, refetchOnMount: "always" });
  const rows = useMemo(() => (q.data?.proposals ?? []).filter((p) => p.state === "" || p.state === "pending").sort((a, b) => b.created - a.created), [q.data]);
  return { rows, ...listState(q) };
}

const answerWords = (p: Proposal, yes: boolean): string => (!yes ? t.wontKeep : p.kind === "memory" ? t.willRemember : p.kind === "skill" ? t.willLearn : t.markedDone);

/**
 * A review's Approve or Reject. A memory or a skill leaves at once with Undo and is sent when the
 * Undo time is over. A calendar Approve starts a real write, so it is never optimistic (DESIGN
 * §8.2): it is sent at once, the row waits, and a write that needs your OK leads to it.
 */
export function useReviewAct(): RowActs<(p: Proposal, yes: boolean) => void> & { waiting: ReadonlySet<number> } {
  const { link } = useServices();
  const { show } = useToasts();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [gone, hide, unhide] = useIdSet();
  const [rollback, back, settle] = useIdSet();
  const [waiting, wait, done] = useIdSet();
  const self = useRef<(p: Proposal, yes: boolean) => void>(() => undefined);
  const answer = useCallback((p: Proposal, yes: boolean) => {
    if (!link) return;
    settle(p.id);
    const refused = (e: unknown) => {
      unhide(p.id);
      done(p.id);
      back(p.id);
      show(why(e), { label: t.tryAgain, run: () => { self.current(p, yes); } });
    };
    if (yes && p.kind === "calendar") {
      wait(p.id);
      link.call("review.approve", { id: p.id }).then(
        (r) => {
          done(p.id);
          void client.invalidateQueries({ queryKey: qk.reviews() });
          if (r.state === "needs_approval" && r.approval_id) void navigate({ to: "/inbox/$segment", params: { segment: "needs-you" }, search: { row: `approval:${r.approval_id}` } });
        },
        refused,
      );
      return;
    }
    hide(p.id);
    const timer = setTimeout(() => {
      link.call(yes ? "review.approve" : "review.reject", { id: p.id }).then(() => client.invalidateQueries({ queryKey: qk.reviews() }), refused);
    }, ms("undoHold"));
    show(answerWords(p, yes), { label: t.undo, run: () => { clearTimeout(timer); unhide(p.id); } });
  }, [link, show, client, navigate, hide, unhide, back, settle, wait, done]);
  useEffect(() => { self.current = answer; }, [answer]);
  return { gone, rollback, waiting, act: answer };
}

/** The words a review shows: the memory's text, the skill's name, the event's title. */
export const reviewText = (p: Proposal): string => {
  const pl = p.payload as Record<string, unknown>;
  if (p.kind === "skill" && typeof pl.name === "string" && typeof pl.description === "string" && pl.name && pl.description.trim()) return `${pl.name}: ${pl.description}`;
  for (const k of ["text", "content", "name", "title", "summary"]) {
    const v = pl[k];
    if (typeof v === "string" && v.trim()) return v;
  }
  return t.review.other;
};

// ------------------------------------------------------------------ Messages

export interface ThreadRow {
  thread: string;
  botId: string;
  name: string;
  last: InboxMessage;
  /** Messages not yet acked: what opening the thread acks. */
  unread: number[];
}

/** One row per thread, newest message first. */
export function useThreads(): ListState & { rows: ThreadRow[] } {
  const q = useCoreQuery(qk.inbox(), (link) => link.call("inbox.list", {}));
  const rows = useMemo(() => {
    const by = new Map<string, ThreadRow>();
    for (const m of q.data?.messages ?? []) {
      const key = m.thread || `m${String(m.id)}`;
      const row = by.get(key);
      const unread = m.state !== "acked" ? [m.id] : [];
      if (!row) {
        by.set(key, { thread: m.thread, botId: m.conversation_bot_id || m.from, name: m.sender_name || m.from, last: m, unread });
        continue;
      }
      row.unread.push(...unread);
      if (m.created > row.last.created) row.last = m;
    }
    return [...by.values()].sort((a, b) => b.last.created - a.last.created);
  }, [q.data]);
  return { rows, ...listState(q) };
}

export interface ThreadView {
  loaded: boolean;
  messages: InboxMessage[];
  reply: (body: string) => void;
}

/** An open thread: its messages (with replies sent from here shown at once), its reply, and its ack. */
export function useThread(row: ThreadRow): ThreadView {
  const { link } = useServices();
  const { show } = useToasts();
  const client = useQueryClient();
  const q = useCoreQuery(qk.inboxThread(row.thread), (l) => l.call("inbox.thread", { thread: row.thread }), { when: row.thread !== "" });
  const [mine, setMine] = useState<InboxMessage[]>([]);
  const [acked] = useState(() => new Set<number>());
  const unread = row.unread.join(",");
  useEffect(() => {
    if (!link || !unread) return;
    for (const id of unread.split(",").map(Number)) {
      if (acked.has(id)) continue;
      acked.add(id);
      link.call("inbox.ack", { id }).then(() => client.invalidateQueries({ queryKey: qk.inbox() }), () => { acked.delete(id); });
    }
  }, [link, unread, acked, client]);
  const reply = useCallback((body: string) => {
    const text = body.trim();
    if (!link || !text) return;
    const local: InboxMessage = { id: -Date.now(), from: "user", to_agent: row.botId, kind: "msg", body: text, state: "queued", thread: row.thread, created: Date.now(), wake: "", sender_name: "", conversation_bot_id: row.botId };
    setMine((m) => [...m, local]);
    link.call("inbox.send", { to: row.botId, body: text, ...(row.thread ? { thread: row.thread } : {}) }).then(
      () => client.invalidateQueries({ queryKey: qk.inboxThread(row.thread) }),
      (e: unknown) => {
        setMine((m) => m.filter((x) => x !== local));
        show(why(e));
      },
    );
  }, [link, row.botId, row.thread, client, show]);
  const messages = useMemo(() => {
    const base = q.data?.messages ?? [row.last];
    const seen = new Set(base.map((m) => `${m.from}\n${m.body}`));
    return [...base, ...mine.filter((m) => !seen.has(`${m.from}\n${m.body}`))];
  }, [q.data, mine, row.last]);
  return { loaded: q.data !== undefined || q.isError || row.thread === "", messages, reply };
}

/** Recent calls, and whether a phone server is there to make them. */
export function useCalls(): ListState & { recent: RecentCall[]; reachable: boolean } {
  const q = useCoreQuery(qk.calls(), (link) => link.call("phone.calls.list", {}));
  return { recent: q.data?.recent ?? [], reachable: q.data?.reachable ?? false, ...listState(q) };
}

// ------------------------------------------------------------------ Captures (this app only)

export interface Capture {
  id: string;
  name: string;
  size: number;
  at: number;
  botId?: string;
  /** The message's request_id once sent: Waiting while it is in the outbox. */
  requestId?: string;
  archived?: boolean;
}

interface Payload {
  text?: string;
  images?: { mime: string; b64: string }[];
}

const CAPTURES_KEY = "cindro.captures.v1";
const CAPTURES_MAX = 50;
const TEXT_MAX = 64 * 1024;
const IMAGE_MAX = 16 * 1024 * 1024;
const TEXTY = /^(text\/|application\/(json|xml|x-yaml|yaml|csv))/;
const TEXT_EXT = /\.(txt|md|csv|json|ya?ml|xml|log|ini|toml)$/i;

/** Bytes stay in memory for this run only; the list (names, where they went) is saved. */
const payloads = new Map<string, Payload>();
const listeners = new Set<() => void>();
let captures: readonly Capture[] = load();

function load(): readonly Capture[] {
  try {
    const raw = globalThis.localStorage.getItem(CAPTURES_KEY);
    const v: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? (v as Capture[]).filter((c) => typeof c.id === "string" && typeof c.name === "string") : [];
  } catch {
    return [];
  }
}

function save(next: readonly Capture[]) {
  captures = next.slice(0, CAPTURES_MAX);
  try {
    globalThis.localStorage.setItem(CAPTURES_KEY, JSON.stringify(captures));
  } catch {
    // A full store keeps this run's list in memory.
  }
  for (const fn of listeners) fn();
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
};

function readText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => { resolve(typeof r.result === "string" ? r.result : ""); };
    r.onerror = () => { reject(r.error ?? new Error("read failed")); };
    r.readAsText(file);
  });
}

async function payloadOf(file: File): Promise<Payload | undefined> {
  if (file.type.startsWith("image/")) {
    if (file.size > IMAGE_MAX) return undefined;
    const img = await prepareImage(file);
    return { text: t.capturedText(file.name), images: [{ mime: img.mime, b64: img.b64 }] };
  }
  if ((TEXTY.test(file.type) || TEXT_EXT.test(file.name)) && file.size <= TEXT_MAX) {
    const body = await readText(file);
    return { text: `${t.capturedText(file.name)}\n\n\`\`\`\n${body}\n\`\`\`` };
  }
  return undefined;
}

/** Whether a capture's bytes are still here to send again. */
export const canSend = (c: Capture): boolean => payloads.has(c.id);

export interface CaptureView {
  rows: readonly Capture[];
  /** Request ids still in the outbox. */
  waiting: ReadonlySet<string>;
  add: (files: readonly File[]) => void;
  sendTo: (c: Capture, bot: BotRow) => void;
  archive: (id: string) => void;
}

export function useCaptures(): CaptureView {
  const { link } = useServices();
  const { show } = useToasts();
  const list = useSyncExternalStore(subscribe, () => captures, () => captures);
  // The snapshot is a string, so it is the same value until the outbox really changes.
  const outboxSub = useCallback((fn: () => void) => (link ? link.onOutbox(() => { fn(); }) : () => undefined), [link]);
  const waitingKey = useSyncExternalStore(outboxSub, () => idsKey(link?.outbox() ?? []), () => "");
  const waiting = useMemo(() => new Set(waitingKey.split("\n").filter(Boolean)), [waitingKey]);
  const add = useCallback((files: readonly File[]) => {
    for (const file of files) {
      void payloadOf(file).then(
        (p) => {
          if (!p) {
            show(t.tooBig);
            return;
          }
          const c: Capture = { id: crypto.randomUUID(), name: file.name, size: file.size, at: Date.now() };
          payloads.set(c.id, p);
          save([c, ...captures]);
        },
        () => { show(t.failed); },
      );
    }
  }, [show]);
  const sendTo = useCallback((c: Capture, bot: BotRow) => {
    const p = payloads.get(c.id);
    if (!link || !p || !bot.sessionId) return;
    const id = crypto.randomUUID();
    save(captures.map((x) => (x.id === c.id ? { ...x, botId: bot.id, requestId: id } : x)));
    link.send({ session_id: bot.sessionId, text: p.text ?? t.capturedText(c.name), client_message_id: id, ...(p.images ? { images: p.images } : {}) }).catch((e: unknown) => {
      if (!link.outbox().some((i) => i.request_id === id)) show(why(e));
    });
  }, [link, show]);
  const archive = useCallback((id: string) => {
    payloads.delete(id);
    save(captures.map((x) => (x.id === id ? { ...x, archived: true } : x)));
  }, []);
  const rows = useMemo(() => list.filter((c) => !c.archived), [list]);
  return { rows, waiting, add, sendTo, archive };
}

const idsKey = (items: readonly { request_id: string }[]) => items.map((i) => i.request_id).join("\n");

// ------------------------------------------------------------------ deep link (#10)

/** Whether `?row=` names this row; if so it is scrolled into view once it shows. */
export function useRowPulse(key: string): { pulse: boolean; ref: (el: HTMLElement | null) => void } {
  const search: AppSearch = useSearch({ strict: false });
  const pulse = search.row === key;
  const ref = useCallback((el: HTMLElement | null) => {
    if (pulse && el) el.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [pulse]);
  return { pulse, ref };
}
