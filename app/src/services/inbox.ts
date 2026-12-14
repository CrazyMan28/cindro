/**
 * The Inbox's data (S09, PLAN S09 build notes). Needs you comes from the store (live approvals and
 * questions); Updates and Messages are Core queries that Core's events read again (`notify.event`,
 * `proactive.changed`, `inbox.message`); reviews have no event, so they are read again while shown.
 * Every act shows at once and comes back with Core's words if Core refuses (DESIGN §8.1).
 * Captures live in this app only (Core has no capture store): each is sent to a bot's chat.
 */
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { type DragEvent, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { inbox as t } from "../copy/strings";
import type { InboxMessage, ItemAction, Notification, ProactiveItem, Proposal, RecentCall } from "../protocol/contractA/methods/inbox";
import { CoreError } from "../protocol/contractA/errors";
import { ms } from "../design/motion";
import { tokens } from "../design/tokens";
import { prefersReducedMotion } from "../design/reducedMotion";
import { qk } from "../query/keys";
import type { AppSearch } from "../routes/search";
import type { BotRow } from "../screens/bots/model";
import { EXEC_BOT } from "../store/selectors/activity";
import { approvalLive } from "../store/ingest";
import { useBotRows } from "./bots";
import { useCoreQuery } from "./coreQuery";
import { useMinuteNow } from "./home";
import { prepareImage } from "./images";
import { useAppData, useConnection, useServices, useToasts } from "./services";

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
  const { rows } = useBotRows();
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
  /** Whose face the row wears (the bot you talk with; for a team thread, who wrote last). */
  botId: string;
  name: string;
  last: InboxMessage;
  /** Messages not yet acked: what opening the thread acks. */
  unread: number[];
  /** Who a reply goes to: the bot that really wrote (a worker, not its parent). None: no Reply. */
  replyTo?: string;
  /** A thread between two bots (`inbox.threads`): who wrote to whom. Read-only here. */
  between?: { from: string; to: string };
}

/** Senders that are not bots: nothing to reply to. */
const NOT_BOTS: ReadonlySet<string> = new Set(["", "user", "system"]);
/** The team's threads opened for their words, newest first. */
const TEAM_THREADS_MAX = 20;

/** One row per thread: what bots sent you (`inbox.list`), then the team's own threads (`inbox.threads`). */
export function useThreads(): ListState & { rows: ThreadRow[] } {
  const { link } = useServices();
  const { state } = useConnection();
  const nameOf = useBotName();
  const { rows: botRows } = useBotRows();
  const q = useCoreQuery(qk.inbox(), (l) => l.call("inbox.list", {}));
  const on = !!link && state === "connected";
  const call = useCallback(<T,>(fn: (l: NonNullable<typeof link>) => Promise<T>) => () => {
    if (!link) throw new Error("no link");
    return fn(link);
  }, [link]);
  const botIds = useMemo(() => (botRows ?? []).map((b) => b.id), [botRows]);
  // Core sends nothing to you when a bot messages a bot (only when the delivery ends), so the
  // team's threads are read again each time Messages opens.
  const lists = useQueries({ queries: botIds.map((id) => ({ queryKey: qk.inboxThreads(id), queryFn: call((l) => l.call("inbox.threads", { agent: id })), enabled: on, refetchOnMount: "always" as const })) });
  const mailbox = useMemo(() => {
    const by = new Map<string, ThreadRow>();
    // A message you sent yourself (an escalation copy) is not a thread from a bot.
    for (const m of (q.data?.messages ?? []).filter((x) => x.from !== "user")) {
      const key = m.thread || `m${String(m.id)}`;
      const row = by.get(key);
      const unread = m.state !== "acked" ? [m.id] : [];
      if (!row) {
        by.set(key, { thread: m.thread, botId: m.conversation_bot_id || m.from, name: m.conversation_bot_id ? nameOf(m.conversation_bot_id) : m.sender_name || nameOf(m.from), last: m, unread, ...(NOT_BOTS.has(m.from) ? {} : { replyTo: m.from }) });
        continue;
      }
      row.unread.push(...unread);
      if (m.created > row.last.created) {
        row.last = m;
        if (NOT_BOTS.has(m.from)) delete row.replyTo;
        else row.replyTo = m.from;
      }
    }
    return by;
  }, [q.data, nameOf]);
  const teamIds = useMemo(() => {
    const best = new Map<string, number>();
    for (const l of lists) for (const th of l.data?.threads ?? []) if (!mailbox.has(th.thread)) best.set(th.thread, Math.max(best.get(th.thread) ?? 0, th.last_id));
    return [...best.entries()].sort((a, b) => b[1] - a[1]).slice(0, TEAM_THREADS_MAX).map(([th]) => th);
  }, [lists, mailbox]);
  const bodies = useQueries({ queries: teamIds.map((th) => ({ queryKey: qk.inboxThread(th), queryFn: call((l) => l.call("inbox.thread", { thread: th })), enabled: on, refetchOnMount: "always" as const })) });
  const rows = useMemo(() => {
    const team: ThreadRow[] = [];
    for (const b of bodies) {
      const msgs = b.data?.messages ?? [];
      const last = msgs.reduce<InboxMessage | undefined>((a, m) => (!a || m.created >= a.created ? m : a), undefined);
      if (!last) continue;
      const withYou = msgs.some((m) => m.from === "user" || m.to_agent === "user");
      if (withYou) {
        // A thread you started that no bot has answered yet.
        const bot = last.from === "user" ? last.to_agent : last.from;
        team.push({ thread: last.thread, botId: bot, name: nameOf(bot), last, unread: [], ...(NOT_BOTS.has(bot) ? {} : { replyTo: bot }) });
      } else {
        team.push({ thread: last.thread, botId: last.from, name: nameOf(last.from), last, unread: [], between: { from: last.from, to: last.to_agent } });
      }
    }
    return [...mailbox.values(), ...team].sort((a, b) => b.last.created - a.last.created);
  }, [mailbox, bodies, nameOf]);
  const base = listState(q);
  return { rows, ...base, loaded: base.loaded && lists.every((l) => l.data !== undefined || l.isError) };
}

export interface ThreadView {
  loaded: boolean;
  messages: InboxMessage[];
  /** Absent when the thread can't be answered here (a team thread, a system message). */
  reply?: (body: string) => void;
}

type Local = InboxMessage & { serverId?: number };

/**
 * An open thread: its messages (replies sent from here shown at once, until Core's copy with the
 * same id arrives), its reply to whoever really wrote, and its ack. In your own threads the bots'
 * side talk (an escalation's copy to exec, exec's answer to the bot) is left out.
 */
export function useThread(row: ThreadRow): ThreadView {
  const { link } = useServices();
  const { show } = useToasts();
  const client = useQueryClient();
  const q = useCoreQuery(qk.inboxThread(row.thread), (l) => l.call("inbox.thread", { thread: row.thread }), { when: row.thread !== "" });
  const [mine, setMine] = useState<Local[]>([]);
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
  const to = row.replyTo;
  const again = useRef<(body: string) => void>(() => undefined);
  const reply = useCallback((body: string) => {
    const text = body.trim();
    if (!link || !text || !to) return;
    const local: Local = { id: -Date.now(), from: "user", to_agent: to, kind: "msg", body: text, state: "queued", thread: row.thread, created: Date.now(), wake: "", sender_name: "", conversation_bot_id: row.botId };
    setMine((m) => [...m, local]);
    link.call("inbox.send", { to, body: text, ...(row.thread ? { thread: row.thread } : {}) }).then(
      (r) => {
        setMine((m) => m.map((x) => (x === local ? { ...x, serverId: r.id } : x)));
        return client.invalidateQueries({ queryKey: qk.inboxThread(row.thread) });
      },
      (e: unknown) => {
        setMine((m) => m.filter((x) => x !== local));
        show(why(e), { label: t.tryAgain, run: () => { again.current(text); } });
      },
    );
  }, [link, to, row.botId, row.thread, client, show]);
  useEffect(() => { again.current = reply; }, [reply]);
  const messages = useMemo(() => {
    const all = q.data?.messages ?? [row.last];
    const base = row.between ? all : all.filter((m) => m.to_agent === "user" || m.from === "user");
    const ids = new Set(base.map((m) => m.id));
    return [...base, ...mine.filter((m) => m.serverId === undefined || !ids.has(m.serverId))];
  }, [q.data, mine, row.last, row.between]);
  return { loaded: q.data !== undefined || q.isError || row.thread === "", messages, ...(to ? { reply } : {}) };
}

/** Recent calls, and whether a phone server is there to make them. */
export function useCalls(): ListState & { recent: RecentCall[]; reachable: boolean } {
  const q = useCoreQuery(qk.calls(), (link) => link.call("phone.calls.list", {}));
  return { recent: q.data?.recent ?? [], reachable: q.data?.reachable ?? false, ...listState(q) };
}

// ------------------------------------------------------------------ Captures (this app only)

/** How a capture came in: dropped on the Inbox, picked with the file picker, or shared (A07). */
export type CaptureVia = "drop" | "picker" | "share";

export interface Capture {
  id: string;
  name: string;
  size: number;
  at: number;
  via?: CaptureVia;
  botId?: string;
  /** The message's request_id once sent: Waiting while it is in the outbox. */
  requestId?: string;
  /** Core refused it for good (or it never reached the outbox): Core's words. */
  failed?: string;
  archived?: boolean;
}

export interface Payload {
  text?: string;
  images?: { mime: string; b64: string }[];
}

const CAPTURES_KEY = "cindro.captures.v1";
export const CAPTURES_MAX = 50;
const TEXT_MAX = 64 * 1024;
const IMAGE_MAX = 16 * 1024 * 1024;
/** The most one capture's message may carry (base64 characters): one WebSocket frame, one outbox row. */
export const PAYLOAD_MAX_CHARS = 4 * 1024 * 1024;
const TEXTY = /^(text\/|application\/(json|xml|x-yaml|yaml|csv))/;
const TEXT_EXT = /\.(txt|md|csv|json|ya?ml|xml|log|ini|toml)$/i;
/** Images a model takes: not SVG (a script, and it may not decode). */
const IMAGE_TYPES = /^image\/(png|jpe?g|gif|webp|bmp)$/;

/** Why a file can't be a capture from here, if it can't: its kind, or its size. */
export function captureProblem(file: Pick<File, "name" | "type" | "size">): "type" | "size" | undefined {
  if (file.type.startsWith("image/")) {
    if (!IMAGE_TYPES.test(file.type)) return "type";
    return file.size > IMAGE_MAX ? "size" : undefined;
  }
  if (TEXTY.test(file.type) || TEXT_EXT.test(file.name)) return file.size > TEXT_MAX ? "size" : undefined;
  return "type";
}

/** Whether a prepared message is small enough to send in one go. */
export const payloadFits = (p: Payload): boolean => (p.text?.length ?? 0) + (p.images ?? []).reduce((n, i) => n + i.b64.length, 0) <= PAYLOAD_MAX_CHARS;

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
  // Bytes whose capture fell off the list go with it.
  const kept = new Set(captures.map((c) => c.id));
  for (const id of [...payloads.keys()]) if (!kept.has(id)) payloads.delete(id);
  try {
    globalThis.localStorage.setItem(CAPTURES_KEY, JSON.stringify(captures));
  } catch {
    // A full store keeps this run's list in memory.
  }
  for (const fn of listeners) fn();
}

/** A capture without some of its fields (a send forgotten, a refusal cleared). */
const omit = (c: Capture, ...keys: ("failed" | "requestId" | "botId")[]): Capture =>
  Object.fromEntries(Object.entries(c).filter(([k]) => !(keys as string[]).includes(k))) as unknown as Capture;

const patch = (id: string, change: (c: Capture) => Capture) => { save(captures.map((x) => (x.id === id ? change(x) : x))); };

/** A new capture, newest first, with its bytes for this run. */
export function addCapture(c: Capture, p: Payload): void {
  payloads.set(c.id, p);
  save([c, ...captures]);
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

async function payloadOf(file: File): Promise<Payload> {
  if (file.type.startsWith("image/")) {
    const img = await prepareImage(file);
    return { text: t.capturedText(file.name), images: [{ mime: img.mime, b64: img.b64 }] };
  }
  const body = await readText(file);
  return { text: `${t.capturedText(file.name)}\n\n\`\`\`\n${body}\n\`\`\`` };
}

/** Whether a capture's bytes are still here to send again. */
export const canSend = (c: Capture): boolean => payloads.has(c.id);

/** An image capture's picture for this run (an object URL), when the platform makes one. */
const previews = new Map<string, string>();
export const previewOf = (id: string): string | undefined => previews.get(id);

export interface CaptureView {
  rows: readonly Capture[];
  /** Request ids still on their way in the outbox. */
  waiting: ReadonlySet<string>;
  add: (files: readonly File[], via: CaptureVia) => string[];
  sendTo: (c: Capture, bot: BotRow) => void;
  retry: (c: Capture) => void;
  discard: (c: Capture) => void;
  archive: (id: string) => void;
}

export function useCaptures(): CaptureView {
  const { link } = useServices();
  const { show } = useToasts();
  const list = useSyncExternalStore(subscribe, () => captures, () => captures);
  // The snapshot is a string, so it is the same value until the outbox really changes.
  const outboxSub = useCallback((fn: () => void) => (link ? link.onOutbox(() => { fn(); }) : () => undefined), [link]);
  const outboxKey = useSyncExternalStore(outboxSub, () => outboxWords(link?.outbox() ?? []), () => "");
  const { waiting, failed } = useMemo(() => {
    const w = new Set<string>();
    const f = new Map<string, string>();
    for (const line of outboxKey.split("\n").filter(Boolean)) {
      const [id = "", ...why] = line.split("\t");
      if (why.length > 0) f.set(id, why.join("\t"));
      else w.add(id);
    }
    return { waiting: w, failed: f };
  }, [outboxKey]);
  const add = useCallback((files: readonly File[], via: CaptureVia) => {
    const ids: string[] = [];
    for (const file of files) {
      const problem = captureProblem(file);
      if (problem) {
        show(problem === "type" ? t.cantSendType : t.tooBig);
        continue;
      }
      const c: Capture = { id: crypto.randomUUID(), name: file.name, size: file.size, at: Date.now(), via };
      ids.push(c.id);
      void payloadOf(file).then(
        (p) => {
          if (!payloadFits(p)) {
            show(t.tooBig);
            return;
          }
          if (file.type.startsWith("image/") && typeof URL.createObjectURL === "function") previews.set(c.id, URL.createObjectURL(file));
          addCapture(c, p);
        },
        () => { show(t.failed); },
      );
    }
    return ids;
  }, [show]);
  const sendTo = useCallback((c: Capture, bot: BotRow) => {
    const p = payloads.get(c.id);
    if (!link || !p || !bot.sessionId) return;
    const id = crypto.randomUUID();
    patch(c.id, (x) => ({ ...omit(x, "failed"), botId: bot.id, requestId: id }));
    link.send({ session_id: bot.sessionId, text: p.text ?? t.capturedText(c.name), client_message_id: id, ...(p.images ? { images: p.images } : {}) }).catch((e: unknown) => {
      show(why(e));
      // Not kept in the outbox (refused before it got there): say so on the row too.
      if (!link.outbox().some((i) => i.request_id === id)) patch(c.id, (x) => ({ ...x, failed: why(e) }));
    });
  }, [link, show]);
  const retry = useCallback((c: Capture) => {
    if (!link || !c.requestId) return;
    patch(c.id, (x) => omit(x, "failed"));
    link.retrySend(c.requestId).catch((e: unknown) => { show(why(e)); });
  }, [link, show]);
  const discard = useCallback((c: Capture) => {
    if (c.requestId && link) link.discardSend(c.requestId);
    patch(c.id, (x) => omit(x, "failed", "requestId", "botId"));
  }, [link]);
  const archive = useCallback((id: string) => {
    patch(id, (x) => ({ ...x, archived: true }));
    const timer = setTimeout(() => {
      if (captures.find((x) => x.id === id)?.archived) payloads.delete(id);
    }, ms("undoHold"));
    show(t.archived, { label: t.undo, run: () => { clearTimeout(timer); patch(id, (x) => ({ ...x, archived: false })); } });
  }, [show]);
  const rows = useMemo(
    () => list.filter((c) => !c.archived).map((c) => (c.requestId && failed.has(c.requestId) ? { ...c, failed: failed.get(c.requestId) || t.failed } : c)),
    [list, failed],
  );
  return { rows, waiting, add, sendTo, retry, discard, archive };
}

/** The outbox as one string: each request id, and Core's words when it was refused for good. */
const outboxWords = (items: readonly { request_id: string; failed?: { message: string } }[]) =>
  items.map((i) => (i.failed ? `${i.request_id}\t${i.failed.message}` : i.request_id)).join("\n");

const COARSE = "(pointer: coarse)";

/** A touch screen: no hover, nothing to drop files with. */
/**
 * A swipe on a card (BRIEF §4, touch only): right is OK, left is Not now. It acts once the card
 * went far enough, or on a quick flick the same way; anything less springs back.
 */
export function swipeAct(offset: number, velocity: number): "right" | "left" | undefined {
  const far = tokens.size.swipe;
  const fast = tokens.motion.flick;
  if (offset >= far || (offset > 0 && velocity >= fast)) return "right";
  if (offset <= -far || (offset < 0 && velocity <= -fast)) return "left";
  return undefined;
}

export function useCoarsePointer(): boolean {
  const sub = useCallback((fn: () => void) => {
    const mq = typeof globalThis.matchMedia === "function" ? globalThis.matchMedia(COARSE) : undefined;
    mq?.addEventListener("change", fn);
    return () => { mq?.removeEventListener("change", fn); };
  }, []);
  return useSyncExternalStore(sub, () => typeof globalThis.matchMedia === "function" && globalThis.matchMedia(COARSE).matches, () => false);
}

/** A file dropped anywhere on the Inbox becomes a capture, shown on Captures (P.inbox-capture). */
export function useDropCapture(): { over: boolean; handlers: { onDragOver: (e: DragEvent) => void; onDragLeave: () => void; onDrop: (e: DragEvent) => void } } {
  const view = useCaptures();
  const navigate = useNavigate();
  const [over, setOver] = useState(false);
  const handlers = useMemo(() => ({
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      setOver(true);
    },
    onDragLeave: () => { setOver(false); },
    onDrop: (e: DragEvent) => {
      const files = [...e.dataTransfer.files];
      setOver(false);
      if (files.length === 0) return;
      e.preventDefault();
      const [first] = view.add(files, "drop");
      if (first) void navigate({ to: "/inbox/$segment", params: { segment: "messages" }, search: { row: `capture:${first}` } });
    },
  }), [view, navigate]);
  return { over, handlers };
}

/** What a bot's chat is doing now: the title of its running job, if any (FEATURES Core gap: no capture state). */
export function useChatWork(sessionId: string | undefined): string | undefined {
  return useAppData((d) => (sessionId ? Object.values(d.jobs).find((j) => j.session_id === sessionId && j.active)?.title : undefined));
}

// ------------------------------------------------------------------ deep link (#10)

/** Whether `?row=` names this row; if so it is scrolled into view once it shows. */
/** How a deep-linked row is marked: two amber beats, a still ring under reduced motion, or none. */
export type PulseMark = "true" | "still" | "false";

/**
 * #10: the row the URL names (`?row=`) scrolls into view and, once the scroll has settled, rings
 * twice (DESIGN §7.4); under reduced motion it jumps there and holds a still ring instead. Then
 * the row leaves the URL, so it rings once per arrival, not again on a refetch or filter change.
 */
export function useRowPulse(key: string): { pulse: PulseMark; ref: (el: HTMLElement | null) => void } {
  const search: AppSearch = useSearch({ strict: false });
  const navigate = useNavigate();
  const here = search.row === key;
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [pulse, setPulse] = useState<PulseMark>("false");
  useEffect(() => {
    if (!here || !el) return;
    const still = prefersReducedMotion();
    const region = el.closest<HTMLElement>('[data-region="center"]');
    const timers: number[] = [];
    let rung = false;
    const ring = () => {
      if (rung) return;
      rung = true;
      setPulse(still ? "still" : "true");
      timers.push(window.setTimeout(() => {
        setPulse("false");
        void navigate({
          to: ".",
          replace: true,
          search: (prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => k !== "row")),
        });
      }, still ? ms("doneHold") : ms("pulse") * 2));
    };
    el.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" });
    region?.addEventListener("scrollend", ring, { once: true });
    // No scrollend when nothing had to move (or the browser lacks it): ring after the longest glide.
    timers.push(window.setTimeout(ring, still ? 0 : ms("big")));
    return () => {
      region?.removeEventListener("scrollend", ring);
      for (const id of timers) window.clearTimeout(id);
      setPulse("false");
    };
  }, [here, el, navigate]);
  return { pulse, ref: setEl };
}
