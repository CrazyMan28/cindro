/**
 * The app's live state (ARCHITECTURE 5.1): one pure reducer, `ingest(state, input)`, fed by
 * Core events and by RPC results. Slices are plain records; nothing here knows about React.
 *
 * Shapes are Core's own (daemon/src: announceJob, pendingAskJson, PhoneCall::toJson,
 * security approval). Unknown fields are kept; a malformed payload is ignored, never thrown on.
 */
import { createStore, type StoreApi } from "zustand/vanilla";
import type { CoreEvent } from "../protocol/link/CoreLink";

type Obj = Record<string, unknown>;

export interface Message {
  seq?: number;
  role: string;
  text: string;
  ts?: number;
  aside?: true;
  message_id?: string;
}

/** The tool call in flight. Core sends call_id, name, args and server only: no plain phrase. */
export interface ToolNow {
  name: string;
  /** When this app heard the call (its own clock). */
  since: number;
  /** For start_job: the title the bot gave the job (`args.title`). */
  title?: string;
}

/** One sequenced session event as Core stored it (session.event / session.history rows). */
export interface Row {
  seq: number;
  /** Core's timestamp (display, and differences between two Core times). */
  ts: number;
  /** When this app heard a live row (its own clock): live counters use it, never Core's ts. */
  at?: number;
  ev: Obj;
}

/** A file Core pushed to the session (Contract C `file.offer`; the bytes are fetched on Save). */
export interface FileOffer {
  file_id: string;
  name: string;
  size?: number;
  mime?: string;
}

export interface SessionView {
  messages: Message[];
  /** Every sequenced event, once each, in seq order: what the thread is drawn from (S04). */
  rows: Row[];
  /** The lowest seq loaded, for the next history page's before_seq. */
  oldestSeq?: number;
  /** Whether Core may hold older rows: the last history page came back full. */
  hasOlder?: boolean;
  /** The model the session asked for (session.history `session.model`). */
  model?: string;
  offers?: FileOffer[];
  /** The highest seq seen; -1 before any (Core's seqs start at 0). */
  lastSeq: number;
  /** A history page was applied, so the seqs after it are known to follow on. */
  paged?: true;
  /**
   * The first seq Core skipped live (S05): it pushes no session.event for a user message in a chat
   * that isn't a talker's, only stores it. Cleared by a history page that reaches past it.
   */
  hole?: number;
  // Liveness times are this app's receipt times (`Input.at`), never Core's ts: one clock, so a
  // skewed Core cannot fake silence. Core's ts stays on messages for display.
  working: boolean;
  thinking: boolean;
  streaming: string;
  tool?: ToolNow;
  turnStartedAt?: number;
  lastEventAt?: number;
  /** When this app saw the last turn finish well (live only; not after an error or a stop). */
  finishedAt?: number;
  /** When this app saw the last turn stopped (final{cancelled:true}; live only). */
  stoppedAt?: number;
  /** Core accepted session.cancel and the turn has not ended yet: shown as "Stopping…". */
  stopping?: true;
  /**
   * What was streaming when a turn was stopped, by the stop's seq: Core keeps no deltas, so
   * this is the only copy of the reply the user was reading (live only, memory only).
   */
  partials?: Record<number, string>;
  error?: string;
}

export type JobState = "queued" | "running" | "needs_input" | "done" | "failed" | "cancelled";

export interface Job extends Obj {
  id: string;
  session_id: string;
  title: string;
  state: JobState;
  status: string;
  active: boolean;
  started?: number;
  agent?: string;
  question?: string;
  /** When this app last heard about the job (its own clock). */
  seenAt: number;
  /** When this app heard the job enter its current state (its own clock): the work's start. */
  since: number;
  /** This app saw the job end (live), so its card holds Done before it becomes a receipt. */
  endedHere?: boolean;
}

/** PolicyEngine's card on an approval (S06). Its `title` is machine words, never shown. */
export interface ApprovalCardInfo {
  title?: string;
  why?: string;
  what?: string;
  target?: string;
  risk?: string;
  rule_ids?: string[];
  safer?: string[];
  detail?: { kind?: string; text?: string };
  choices?: string[];
  bot_id?: string;
}

/** A worker's or subagent's ask also belongs to its bot's chat (Core's approvalChatLink). */
export interface ApprovalLink {
  /** The bot chat that shows it; `session_id` is then the worker's session. */
  chat_session_id?: string;
  job_id?: string;
  /** The job's title, for "From <bot>'s task: <title>". */
  job_title?: string;
}

/** What this app answered and Core took (`approval.respond` answered `{}` or `{warning}`). */
export interface SentAnswer {
  decision: string;
  scope: string;
}

export interface Approval extends Obj, ApprovalLink {
  approval_id: string;
  kind?: string;
  card?: ApprovalCardInfo;
  /** What may be approved: `once`, `task`, `standing`. */
  challenge?: { scopes?: string[] };
  /** Empty for asks with no chat (security, installs): those belong to the exec bot, as in Core's face. */
  session_id: string;
  question: string;
  risk?: string;
  seenAt: number;
  /**
   * When the approval runs out, by this app's clock: its life in Core (`expires_at - created_at`)
   * counted from when this app first heard of it. Core erases an expired ask without an event.
   */
  expiresAt?: number;
  /** Core took this app's answer; it leaves when Core resolves it or stops listing it. */
  sent?: SentAnswer;
  /** Its chat's last seq when this app first saw it: the card sits after that row. */
  afterSeq?: number;
}

export interface Question extends Obj {
  question_id: string;
  session_id: string;
  question: string;
  options: string[];
  job_id?: string;
  /** The job's title, for "From <bot>'s task: <title>". */
  title?: string;
  seenAt: number;
  /** Its chat's last seq when this app first saw it: the card sits after that row. */
  afterSeq?: number;
}

/** A resolved approval, kept so its card collapses into a receipt (S06). */
export interface Resolved extends ApprovalLink {
  approval_id: string;
  session_id: string;
  question: string;
  decision: string;
  /**
   * Core's `by_device`: `admin`, `device:<id>`, `policy`, `daemon`, or "" (an emergency stop
   * sends none; approval.status doesn't say).
   */
  by: string;
  at: number;
  seenAt: number;
  /** The scope this app's own answer got (`once` when Core couldn't save a wider grant). */
  scope?: string;
  /** Core's warning when it approved once instead of the scope asked for. */
  warning?: string;
  /** Core approved it but couldn't apply the change (ControlServer `apply_error`). */
  apply_error?: string;
  /** Core's note on the resolve (`emergency stop`). */
  note?: string;
  /** The bot the card named (PolicyEngine `card.bot_id`). */
  bot_id?: string;
  /** Where its card sat in the chat (the approval's `afterSeq`). */
  afterSeq?: number;
}

/** A resolved question, kept so its card says how it ended (S06). */
export interface Answered {
  question_id: string;
  session_id: string;
  question: string;
  reason: string;
  at: number;
  /** When this app first saw the question (its clock); `at` when it never saw it asked. */
  seenAt: number;
  job_id?: string;
  /** Where its card sat in the chat (the question's `afterSeq`). */
  afterSeq?: number;
}

/** A managed action (`action.updated`), for the ghost approval (S06). */
export interface Action extends Obj {
  action_id: string;
  approval_id?: string;
  session_id: string;
  status: string;
  label?: string;
  seenAt: number;
  /** When this app first heard of the action (its clock): where its ghost sits. */
  firstSeen: number;
  /** It waited on an approval at some point (so moving on without one means your rules allowed it). */
  wasAwaiting: boolean;
}

export interface Call extends Obj {
  call_id: string;
  bot_id: string;
  state: "ringing" | "active" | "ended";
  session_id?: string;
  /** When this app last heard about the call (its own clock). An ended call drops its transcript. */
  seenAt: number;
}

/** An authority change waiting for, or past, its approval (FEATURES X5). */
export interface SecurityChange {
  approval_id: string;
  method: string;
  state: "awaiting" | "applied" | "failed";
  card?: unknown;
  /** Core's error, or the decision that ended the wait: deny, expired or cancelled. */
  error?: string;
  /** When the approval runs out, by this app's clock (from its approval.requested). */
  expiresAt?: number;
  /** When it was applied or failed (this app's clock). */
  settledAt?: number;
  /** The change's params, so Safety can ask again after a section reopens (P06). */
  params?: unknown;
  /** When Core held it (this app's clock): the ask runs out this long after, if Core never said when. */
  startedAt?: number;
  /** Allowed with no apply_error: done on a phone, which never gets configuration_applied. */
  allowed?: true;
  /** Core applied it but couldn't keep its receipt: check the real configuration before retrying. */
  receiptError?: string;
  /** The person has seen how it ended (Safety stops showing it). */
  seen?: true;
  /**
   * The switches a held `settings.set` changes (S12): only its true/false values, never the rest
   * of the patch (it may hold secrets). The sheet finds a wait by its switch, and Core reading the
   * wanted value settles it.
   */
  patch?: Readonly<Record<string, boolean>>;
  /**
   * Which screen's change this is, when one method serves unrelated ones (P07: the Vault's keys and
   * About's auto-update are both `settings.set`, as are the Safety switches): a wait shows only
   * where it was asked. Unset for the method's own screen.
   */
  scope?: string;
}

export interface AppState {
  sessions: Record<string, SessionView>;
  /** session id → bot id (standing sessions). */
  sessionBots: Record<string, string>;
  /** bot id → its name, from `bots.list` (S07: the rail and the Now sheet name busy bots). */
  botNames: Record<string, string>;
  jobs: Record<string, Job>;
  approvals: Record<string, Approval>;
  questions: Record<string, Question>;
  calls: Record<string, Call>;
  security: Record<string, SecurityChange>;
  resolved: Record<string, Resolved>;
  answered: Record<string, Answered>;
  actions: Record<string, Action>;
}

/** How many ended records each slice keeps; the oldest go first. Live ones are never dropped. */
export const KEEP = { endedCalls: 20, endedJobs: 50, settledSecurity: 20, resolvedApprovals: 50, answeredQuestions: 50, endedActions: 50 } as const;

export type Input =
  | { type: "event"; event: CoreEvent; at: number }
  | { type: "rpc"; method: string; params: unknown; result: unknown; at: number; scope?: string };

export const emptyState = (): AppState => ({
  sessions: {},
  sessionBots: {},
  botNames: {},
  jobs: {},
  approvals: {},
  questions: {},
  calls: {},
  security: {},
  resolved: {},
  answered: {},
  actions: {},
});

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

const put = <T>(rec: Record<string, T>, id: string, v: T): Record<string, T> => ({ ...rec, [id]: v });
const drop = <T>(rec: Record<string, T>, id: string): Record<string, T> => {
  if (!(id in rec)) return rec;
  return Object.fromEntries(Object.entries(rec).filter(([k]) => k !== id));
};
const slice = <K extends keyof AppState>(s: AppState, key: K, next: AppState[K]): AppState =>
  next === s[key] ? s : { ...s, [key]: next };

// ── sessions ─────────────────────────────────────────────────────────────────

/** Core numbers a session's events from 0, so "nothing seen" is -1. */
const emptySession = (): SessionView => ({ messages: [], rows: [], lastSeq: -1, working: false, thinking: false, streaming: "" });

/** `rows` with `add` merged in by seq; a row already held wins. Linear when `add` is all newer. */
function mergeRows(rows: readonly Row[], add: readonly Row[]): Row[] {
  if (add.length === 0) return rows as Row[];
  const last = rows.at(-1)?.seq ?? -Infinity;
  const sorted = [...add].sort((a, b) => a.seq - b.seq);
  if ((sorted[0]?.seq ?? 0) > last) {
    const out = [...rows];
    for (const r of sorted) if (r.seq > (out.at(-1)?.seq ?? -Infinity)) out.push(r);
    return out;
  }
  const bySeq = new Map<number, Row>();
  for (const r of sorted) bySeq.set(r.seq, r);
  for (const r of rows) bySeq.set(r.seq, r);
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
}

function toMessage(ev: Obj, seq: number | undefined, ts: number | undefined): Message | undefined {
  const role = str(ev.role);
  const text = str(ev.text);
  if (role === undefined || text === undefined) return undefined;
  const m: Message = { role, text };
  if (seq !== undefined) m.seq = seq;
  if (ts !== undefined) m.ts = ts;
  if (ev.aside === true) m.aside = true;
  const id = str(ev.message_id);
  if (id) m.message_id = id;
  return m;
}

/**
 * One brain event applied to `next`, a fresh copy of the session. With `replay` (a history
 * page) the messages array is already a private copy and is appended in place, so a long
 * replay stays linear, and a turn's end is not stamped: it ended in the past, so it shows no
 * Done or Stopped now. Returns false when the event changes nothing.
 */
function applyEvent(next: SessionView, ev: Obj, seq: number | undefined, ts: number | undefined, at: number, replay: boolean): boolean {
  if (seq !== undefined) next.lastSeq = seq;
  next.lastEventAt = at;
  switch (str(ev.kind)) {
    case "turn_started":
      next.working = true;
      next.thinking = false;
      next.streaming = "";
      delete next.tool;
      delete next.error;
      delete next.finishedAt;
      delete next.stoppedAt;
      delete next.stopping;
      next.turnStartedAt = at;
      return true;
    case "thinking":
      next.working = true;
      next.thinking = true;
      return true;
    case "message_delta":
      next.working = true;
      next.streaming += str(ev.text) ?? "";
      return true;
    case "message": {
      const m = toMessage(ev, seq, ts);
      if (m) {
        if (replay) next.messages.push(m);
        else next.messages = [...next.messages, m];
        if (m.role !== "user") next.streaming = "";
      }
      return true;
    }
    case "tool_call": {
      next.working = true;
      next.thinking = false;
      const tool: ToolNow = { name: str(ev.name) ?? "", since: at };
      const title = tool.name === "start_job" && isObj(ev.args) ? str(ev.args.title) : undefined;
      if (title) tool.title = title;
      next.tool = tool;
      return true;
    }
    case "tool_result":
      delete next.tool;
      return true;
    case "final":
      if (!replay && ev.cancelled === true && next.streaming && seq !== undefined) {
        next.partials = { ...next.partials, [seq]: next.streaming };
      }
      endTurn(next);
      if (!replay) {
        // Stop publishes final{cancelled:true}; a turn that had an error did not finish well.
        if (ev.cancelled === true) next.stoppedAt = at;
        else if (next.error === undefined) next.finishedAt = at;
      }
      return true;
    case "error":
      endTurn(next);
      delete next.finishedAt;
      next.error = str(ev.message) ?? "";
      return true;
    default:
      return seq !== undefined;
  }
}

function endTurn(next: SessionView): void {
  next.working = false;
  next.thinking = false;
  next.streaming = "";
  delete next.tool;
  delete next.stopping;
}

/** Whether `rows` (in seq order) holds `seq`: a binary search. */
function holds(rows: readonly Row[], seq: number): boolean {
  let lo = 0;
  let hi = rows.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const at = rows[mid]?.seq ?? 0;
    if (at === seq) return true;
    if (at < seq) lo = mid + 1;
    else hi = mid - 1;
  }
  return false;
}

/**
 * A row below the cursor that is not held: a replay filled a gap (it landed before this app was
 * subscribed). It joins the thread and the messages in seq order; the turn state, already past
 * it, is not replayed.
 */
function lateRow(s: SessionView, ev: Obj, seq: number, ts: number | undefined, at: number): SessionView {
  if (holds(s.rows, seq)) return s;
  const next: SessionView = { ...s, rows: mergeRows(s.rows, [{ seq, ts: ts ?? at, at, ev }]) };
  if (str(ev.kind) === "message") {
    const m = toMessage(ev, seq, ts);
    if (m) next.messages = mergeBySeq(s.messages, [m]);
  }
  if (next.oldestSeq === undefined || seq < next.oldestSeq) next.oldestSeq = seq;
  return next;
}

/** One live brain event into one session. Returns the same object when nothing changed. */
function sessionStep(s: SessionView, ev: Obj, seq: number | undefined, ts: number | undefined, at: number): SessionView {
  if (seq !== undefined && seq <= s.lastSeq) return lateRow(s, ev, seq, ts, at);
  const next: SessionView = { ...s };
  if (seq !== undefined && s.paged && s.hole === undefined && seq > s.lastSeq + 1) next.hole = s.lastSeq + 1;
  if (seq !== undefined) next.rows = mergeRows(s.rows, [{ seq, ts: ts ?? at, at, ev }]);
  if (next.oldestSeq === undefined && seq !== undefined) next.oldestSeq = seq;
  return applyEvent(next, ev, seq, ts, at, false) ? next : s;
}

function sessionEvent(st: AppState, d: Obj, at: number): AppState {
  const sid = str(d.session_id);
  if (!sid || !isObj(d.ev)) return st;
  const cur = st.sessions[sid] ?? emptySession();
  const next = sessionStep(cur, d.ev, num(d.seq), num(d.ts), at);
  return next === cur ? st : slice(st, "sessions", put(st.sessions, sid, next));
}

/** Core's session row states in which a turn may still be running (SessionStore `state`). */
const RUNNING_STATES: ReadonlySet<string> = new Set(["running", "starting"]);

/**
 * Merge a history page with what live events already built.
 *
 * - Rows newer than the live cursor are replayed on top of the live session, so the live turn
 *   (working, tool, start time, error) is kept and only moved forward.
 * - Older rows only add their messages, slotted in by seq. On a duplicate seq the live copy wins:
 *   a compact history caps long fields. Unsequenced live messages keep their place.
 * - Tie-break: on an equal cursor the live turn state stands (history adds no rows to it).
 * - Core's `session.state` is the truth about a turn the history has caught up with: when it is
 *   not running, nothing is working (a daemon that died mid-turn leaves no final).
 */
function sessionHistory(st: AppState, params: unknown, result: unknown, at: number): AppState {
  if (!isObj(result)) return st;
  const sess = isObj(result.session) ? result.session : {};
  const sid = str(sess.id) ?? (isObj(params) ? str(params.session_id) : undefined);
  if (!sid) return st;
  let out = st;
  const bot = str(sess.standing_bot_id);
  if (bot && st.sessionBots[sid] !== bot) out = slice(out, "sessionBots", put(out.sessionBots, sid, bot));
  const rows = (Array.isArray(result.events) ? result.events.filter(isObj) : [])
    .filter((r) => isObj(r.ev))
    .map((r) => ({ seq: num(r.seq), ts: num(r.ts), ev: r.ev as Obj }));
  const live = out.sessions[sid] ?? emptySession();

  // Older rows: messages only, merged by seq under the live ones.
  const older: Message[] = [];
  for (const r of rows) {
    if (r.seq === undefined || r.seq > live.lastSeq || str(r.ev.kind) !== "message") continue;
    const m = toMessage(r.ev, r.seq, r.ts);
    if (m) older.push(m);
  }
  const next: SessionView = { ...live, messages: mergeBySeq(live.messages, older) };
  const sequenced: Row[] = [];
  for (const r of rows) if (r.seq !== undefined) sequenced.push({ seq: r.seq, ts: r.ts ?? 0, ev: r.ev });
  sequenced.sort((a, b) => a.seq - b.seq);
  next.rows = mergeRows(foldedThinking(live.rows, sequenced, num(result.last_seq)), sequenced);
  const pageOldest = sequenced[0]?.seq;
  const firstPage = !isObj(params) || params.before_seq === undefined;
  // A page that reaches further back than what is held (or the first page, when nothing has said
  // yet) says whether there is more before it: Core's has_more, else whether it came back full.
  if (pageOldest !== undefined && (live.oldestSeq === undefined || pageOldest <= live.oldestSeq || (firstPage && live.hasOlder === undefined))) {
    const limit = isObj(params) ? num(params.limit) : undefined;
    next.hasOlder = typeof result.has_more === "boolean" ? result.has_more : limit !== undefined && rows.length >= limit;
  } else if (sequenced.length === 0 && !firstPage) {
    next.hasOlder = false;
  }
  const first = next.rows[0]?.seq;
  if (first !== undefined) next.oldestSeq = first;
  const model = str(sess.model);
  if (model) next.model = model;

  // Newer rows: replayed on top of the live turn.
  let histLast = num(result.last_seq) ?? -1;
  for (const r of rows) {
    if (r.seq !== undefined) histLast = Math.max(histLast, r.seq);
    if (r.seq === undefined || r.seq <= next.lastSeq) continue;
    applyEvent(next, r.ev, r.seq, r.ts, at, true);
  }

  next.paged = true;
  if (next.hole !== undefined && histLast >= next.hole) delete next.hole;

  const state = str(sess.state);
  if (state !== undefined && !RUNNING_STATES.has(state) && histLast >= live.lastSeq && next.working) endTurn(next);
  return slice(out, "sessions", put(out.sessions, sid, next));
}

/**
 * Held rows without the thinking chunks a compact page folded: Core merges a run of thinking
 * chunks into one row at the run's first seq, with the whole text. Held thinking rows from that
 * seq up to the page's next row (or its last_seq, for the page's newest row) are covered by it;
 * the page's row replaces them, so the text is not doubled.
 */
function foldedThinking(held: readonly Row[], page: readonly Row[], lastSeq: number | undefined): readonly Row[] {
  const spans: [number, number][] = [];
  page.forEach((r, i) => {
    if (str(r.ev.kind) !== "thinking") return;
    const end = page[i + 1]?.seq ?? (lastSeq === undefined ? r.seq : lastSeq + 1);
    spans.push([r.seq, end]);
  });
  if (spans.length === 0) return held;
  const covered = (seq: number) => spans.some(([from, to]) => seq >= from && seq < to);
  const out = held.filter((r) => str(r.ev.kind) !== "thinking" || !covered(r.seq));
  return out.length === held.length ? held : out;
}

/**
 * Live messages in their order, with `older` (ascending by seq, none of them newer than the
 * live cursor) slotted in before the first live message with a higher seq. Live copies win
 * on a duplicate seq. Linear in both lists.
 */
function mergeBySeq(live: readonly Message[], older: readonly Message[]): Message[] {
  if (older.length === 0) return [...live];
  const have = new Set<number>();
  for (const m of live) if (m.seq !== undefined) have.add(m.seq);
  const add = older.filter((m) => m.seq !== undefined && !have.has(m.seq)).sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  const out: Message[] = [];
  let i = 0;
  for (const m of live) {
    if (m.seq !== undefined) while (i < add.length && (add[i]?.seq ?? 0) < m.seq) out.push(add[i++] as Message);
    out.push(m);
  }
  while (i < add.length) out.push(add[i++] as Message);
  return out;
}

function fileOffer(st: AppState, d: Obj): AppState {
  const sid = str(d.session_id);
  const file_id = str(d.file_id);
  if (!sid || !file_id) return st;
  const cur = st.sessions[sid] ?? emptySession();
  if (cur.offers?.some((o) => o.file_id === file_id)) return st;
  // The inline bytes (b64) are not kept: Save fetches them with file.get.
  const offer: FileOffer = { file_id, name: str(d.name) ?? file_id };
  const size = num(d.size);
  if (size !== undefined) offer.size = size;
  const mime = str(d.mime);
  if (mime) offer.mime = mime;
  return slice(st, "sessions", put(st.sessions, sid, { ...cur, offers: [...(cur.offers ?? []), offer] }));
}

function botsList(st: AppState, result: unknown): AppState {
  const bots = isObj(result) && Array.isArray(result.bots) ? result.bots.filter(isObj) : [];
  let map = st.sessionBots;
  let names = st.botNames;
  for (const b of bots) {
    const id = str(b.id);
    const sid = str(b.standing_session_id);
    if (id && sid && map[sid] !== id) map = put(map, sid, id);
    const name = str(b.name);
    if (id && name && names[id] !== name) names = put(names, id, name);
    // Asks with no chat (standing orders, security, installs) wait in the executive's chat.
    if (id && b.kind === "executive" && map[""] !== id) map = put(map, "", id);
  }
  return slice(slice(st, "sessionBots", map), "botNames", names);
}

// ── jobs, approvals, questions, calls ────────────────────────────────────────

const JOB_STATES: ReadonlySet<string> = new Set(["queued", "running", "needs_input", "done", "failed", "cancelled"]);

/** `live`: Core announced this change now (job.changed), so an end it carries was seen happening. */
function toJob(d: unknown, at: number, prev?: Job, live = false): Job | undefined {
  if (!isObj(d)) return undefined;
  const id = str(d.id);
  const state = str(d.state);
  if (!id || !state || !JOB_STATES.has(state)) return undefined;
  const active = typeof d.active === "boolean" ? d.active : state === "queued" || state === "running" || state === "needs_input";
  return {
    ...d,
    id,
    session_id: str(d.session_id) ?? "",
    title: str(d.title) ?? "",
    state: state as JobState,
    status: str(d.status) ?? "",
    active,
    seenAt: at,
    since: prev?.state === state ? prev.since : at,
    endedHere: prev?.endedHere === true || (!active && (prev ? prev.active : live)),
  };
}

/** An approval's life in Core (ms), or undefined when it never expires. */
function approvalLife(d: Obj): number | undefined {
  const exp = num(d.expires_at);
  const created = num(d.created_at);
  if (exp === undefined || exp <= 0 || created === undefined) return undefined;
  return Math.max(0, exp - created);
}

const LINK_KEYS = ["chat_session_id", "job_id", "job_title"] as const;

/** The chat link fields Core sent (non-empty strings only). */
function linkOf(d: Obj | undefined): ApprovalLink {
  const out: ApprovalLink = {};
  if (!d) return out;
  for (const k of LINK_KEYS) {
    const v = str(d[k]);
    if (v) out[k] = v;
  }
  return out;
}

/** The chat's last seq right now, or undefined when this app hasn't loaded that chat. */
function chatSeq(st: AppState, sid: string | undefined): number | undefined {
  const last = sid ? st.sessions[sid]?.lastSeq : undefined;
  return last === undefined || last < 0 ? undefined : last;
}

function toApproval(st: AppState, d: unknown, at: number, prev?: Approval): Approval | undefined {
  if (!isObj(d)) return undefined;
  const id = str(d.approval_id);
  if (!id) return undefined;
  const a: Approval = { ...d, approval_id: id, session_id: str(d.session_id) ?? "", question: str(d.question) ?? "", seenAt: prev?.seenAt ?? at };
  if (prev?.sent) a.sent = prev.sent;
  const afterSeq = prev ? prev.afterSeq : chatSeq(st, str(d.chat_session_id) || a.session_id);
  if (afterSeq === undefined) delete a.afterSeq;
  else a.afterSeq = afterSeq;
  const life = approvalLife(d);
  const expiresAt = prev?.expiresAt ?? (life === undefined ? undefined : at + life);
  if (expiresAt === undefined) delete a.expiresAt;
  else a.expiresAt = expiresAt;
  return a;
}

/** Still waiting at `now` (this app's clock)? */
export const approvalLive = (a: { expiresAt?: number }, now: number): boolean => a.expiresAt === undefined || now <= a.expiresAt;

function toQuestion(st: AppState, d: unknown, at: number, prev?: Question): Question | undefined {
  if (!isObj(d)) return undefined;
  const id = str(d.question_id);
  if (!id) return undefined;
  const q: Question = { ...d, question_id: id, session_id: str(d.session_id) ?? "", question: str(d.question) ?? "", options: strs(d.options), seenAt: prev?.seenAt ?? at };
  const afterSeq = prev ? prev.afterSeq : chatSeq(st, q.session_id);
  if (afterSeq === undefined) delete q.afterSeq;
  else q.afterSeq = afterSeq;
  return q;
}

/**
 * An approval is over: it leaves the pending slice and is kept as a receipt (S06), with the
 * question this app saw (or "" when it never saw the ask). A withdrawal is `cancelled` by `policy`.
 */
function resolveApproval(st: AppState, id: string, decision: string, by: string, d: Obj | undefined, at: number): AppState {
  const prev = st.approvals[id];
  const receipt: Resolved = {
    approval_id: id,
    session_id: prev?.session_id ?? str(d?.session_id) ?? "",
    question: prev?.question ?? "",
    decision,
    by,
    at,
    seenAt: prev?.seenAt ?? at,
    ...linkOf(prev),
    ...linkOf(d),
  };
  const sent = prev?.sent;
  if (sent && sent.decision === decision) receipt.scope = sent.scope;
  const bot = prev?.card?.bot_id;
  if (bot) receipt.bot_id = bot;
  const afterSeq = prev ? prev.afterSeq : chatSeq(st, receipt.chat_session_id ?? receipt.session_id);
  if (afterSeq !== undefined) receipt.afterSeq = afterSeq;
  for (const k of ["apply_error", "note", "warning"] as const) {
    const v = str(d?.[k]);
    if (v) receipt[k] = v;
  }
  const out = slice(st, "resolved", put(st.resolved, id, receipt));
  return securityResolved(slice(out, "approvals", drop(out.approvals, id)), id, decision, str(d?.apply_error), at);
}

/** A question is over (answered here or elsewhere, replaced, gone): kept so its card can say so. */
function resolveQuestion(st: AppState, id: string, d: Obj, at: number): AppState {
  const prev = st.questions[id];
  const done: Answered = {
    question_id: id,
    session_id: prev?.session_id ?? str(d.session_id) ?? "",
    question: prev?.question ?? "",
    reason: str(d.reason) ?? "",
    at,
    seenAt: prev?.seenAt ?? at,
  };
  const job = prev?.job_id ?? str(d.job_id);
  if (job) done.job_id = job;
  const afterSeq = prev ? prev.afterSeq : chatSeq(st, done.session_id);
  if (afterSeq !== undefined) done.afterSeq = afterSeq;
  const out = slice(st, "answered", put(st.answered, id, done));
  return slice(out, "questions", drop(out.questions, id));
}

function toAction(d: Obj, at: number, prev?: Action): Action | undefined {
  const id = str(d.action_id);
  const status = str(d.status);
  if (!id || !status) return undefined;
  const a: Action = {
    ...d,
    action_id: id,
    session_id: str(d.session_id) ?? "",
    status,
    seenAt: at,
    firstSeen: prev?.firstSeen ?? at,
    wasAwaiting: prev?.wasAwaiting === true || status === "awaiting_approval",
  };
  const ap = str(d.approval_id);
  if (ap) a.approval_id = ap;
  else delete a.approval_id;
  return a;
}

function toCall(d: unknown, at: number): Call | undefined {
  if (!isObj(d)) return undefined;
  const id = str(d.call_id);
  const state = str(d.state);
  if (!id || (state !== "ringing" && state !== "active" && state !== "ended")) return undefined;
  const c: Call = { ...d, call_id: id, bot_id: str(d.bot_id) ?? "", state, seenAt: at };
  if (state === "ended") delete c.transcript;
  return c;
}

// ── list results (authoritative for what they cover) ─────────────────────────
//
// Core drops records without an event (expired asks, in-memory questions and calls after a
// restart) and its catch-up log does not replay them, so a list result replaces what it covers.
// Services re-seed these on every (re)connect.

const listOf = (result: unknown, key: string): unknown[] => {
  const v = isObj(result) ? result[key] : undefined;
  return Array.isArray(v) ? v : [];
};
const paramStr = (params: unknown, key: string): string | undefined => (isObj(params) ? str(params[key]) || undefined : undefined);

/**
 * Replace the records `covered` selects with `incoming`; keep the rest. Returns `rec` itself
 * when nothing changed.
 */
function replaceCovered<T>(rec: Record<string, T>, incoming: Map<string, T>, covered: (v: T) => boolean): Record<string, T> {
  let changed = false;
  const out: Record<string, T> = {};
  for (const [k, v] of Object.entries(rec)) {
    if (incoming.has(k)) continue;
    if (covered(v)) changed = true;
    else out[k] = v;
  }
  for (const [k, v] of incoming) {
    if (rec[k] !== v) changed = true;
    out[k] = v;
  }
  return changed ? out : rec;
}

function jobsList(st: AppState, params: unknown, result: unknown, at: number): AppState {
  const sid = paramStr(params, "session_id");
  const activeOnly = isObj(params) && params.active_only === true;
  const incoming = new Map<string, Job>();
  for (const j of listOf(result, "jobs")) {
    const job = toJob(j, at, isObj(j) ? st.jobs[str(j.id) ?? ""] : undefined);
    if (job) incoming.set(job.id, job);
  }
  // No session: exactly Core's activeJobs(). A session: its latest jobs (or its active ones).
  const covered = sid === undefined
    ? (j: Job) => j.active
    : (j: Job) => j.session_id === sid && (!activeOnly || j.active);
  return slice(st, "jobs", replaceCovered(st.jobs, incoming, covered));
}

function approvalsPending(st: AppState, result: unknown, at: number): AppState {
  const incoming = new Map<string, Approval>();
  for (const x of listOf(result, "approvals")) {
    const a = toApproval(st, x, at, isObj(x) ? st.approvals[str(x.approval_id) ?? ""] : undefined);
    if (a) incoming.set(a.approval_id, a);
  }
  let out = st;
  // Core took this app's answer and no longer lists it: it is settled, even for the kinds Core
  // resolves without an approval.resolved (takeover, inject, proxmox-op, brain tool approvals).
  for (const a of Object.values(st.approvals)) {
    if (a.sent && !incoming.has(a.approval_id)) out = resolveApproval(out, a.approval_id, a.sent.decision, "admin", undefined, at);
  }
  out = slice(out, "approvals", replaceCovered(out.approvals, incoming, () => true));
  for (const a of incoming.values()) out = securityExpiry(out, a);
  return out;
}

function questionList(st: AppState, params: unknown, result: unknown, at: number): AppState {
  const sid = paramStr(params, "session_id");
  const incoming = new Map<string, Question>();
  for (const x of listOf(result, "questions")) {
    const q = toQuestion(st, x, at, isObj(x) ? st.questions[str(x.question_id) ?? ""] : undefined);
    if (q) incoming.set(q.question_id, q);
  }
  return slice(st, "questions", replaceCovered(st.questions, incoming, (q) => sid === undefined || q.session_id === sid));
}

function callsList(st: AppState, result: unknown, at: number): AppState {
  const incoming = new Map<string, Call>();
  for (const x of listOf(result, "live")) {
    const c = toCall(x, at);
    if (c) incoming.set(c.call_id, c);
  }
  return slice(st, "calls", replaceCovered(st.calls, incoming, (c) => c.state !== "ended"));
}

/** approval.status states that end an approval, as the decision they record. */
const FINAL_STATES: Readonly<Record<string, string | undefined>> = { allow: "allow", always: "allow", deny: "deny", cancelled: "cancelled", expired: "expired" };

/**
 * Core took this app's answer (`{}` or `{warning}`). The approval is not resolved here (nothing
 * optimistic): Core's approval.resolved does that, and it usually comes first. This records the
 * scope the answer got, on the receipt or on the approval until it resolves.
 */
function answerTaken(st: AppState, params: unknown, result: unknown): AppState {
  const id = paramStr(params, "approval_id");
  const decision = paramStr(params, "decision");
  if (!id || !decision) return st;
  const warning = isObj(result) ? str(result.warning) : undefined;
  const scope = decision === "allow" && !warning ? (paramStr(params, "scope") ?? "once") : "once";
  const done = st.resolved[id];
  if (done) {
    if (done.decision !== decision) return st;
    const next: Resolved = { ...done, scope };
    if (warning) next.warning = warning;
    return slice(st, "resolved", put(st.resolved, id, next));
  }
  const live = st.approvals[id];
  return live ? slice(st, "approvals", put(st.approvals, id, { ...live, sent: { decision, scope } })) : st;
}

// ── security (X5) ────────────────────────────────────────────────────────────

/**
 * Core's answer to an authority mutation that must wait for an approval. Only the host security
 * path says state:"awaiting_authorization" (ControlServerSecurityApproval.cpp); install and
 * workspace approvals also say needs_approval but never get security.configuration_applied.
 */
function authorityWait(st: AppState, method: string, params: unknown, result: unknown, at: number, scope?: string): SecurityChange | undefined {
  if (!isObj(result)) return undefined;
  const id = str(result.approval_id);
  if (!id) return undefined;
  // Turning the Safety reviewer on answers only an ask id (P06): it waits for the OK like a held change.
  const promote = method === "judge.promote";
  if (!promote && (result.needs_approval !== true || result.state !== "awaiting_authorization")) return undefined;
  const prev = st.security[id];
  // The OK (or its end) can arrive before Core's reply: what it said is kept.
  const kept = keptParams(method, params);
  const scoped = scope ? { scope } : {};
  if (prev && prev.state !== "awaiting") return { ...prev, method: prev.method || method, params: kept, startedAt: at, ...scoped };
  const w: SecurityChange = { ...prev, approval_id: id, method, state: "awaiting", params: kept, startedAt: at, ...scoped };
  if (result.card !== undefined) w.card = result.card;
  const patch = switches(params);
  if (patch) w.patch = patch;
  const expiresAt = st.approvals[id]?.expiresAt;
  if (expiresAt !== undefined) w.expiresAt = expiresAt;
  const done = st.resolved[id];
  if (done && !done.decision.startsWith("allow")) return { ...w, state: "failed", error: done.decision, settledAt: done.at };
  if (done) w.allowed = true;
  return w;
}

/**
 * The params a wait keeps (P06 asks again with them). A `settings.set` patch may hold secrets
 * (api_keys) and names, so it keeps only its true/false values (S12 review B2, M1).
 */
function keptParams(method: string, params: unknown): unknown {
  if (method !== "settings.set" || !isObj(params) || !isObj(params.patch)) return params;
  return { patch: switches(params) ?? {} };
}

/** The true/false values of a `settings.set` patch, or undefined when it has none. */
function switches(params: unknown): Record<string, boolean> | undefined {
  const patch = isObj(params) && isObj(params.patch) ? params.patch : undefined;
  if (!patch) return undefined;
  const out = Object.fromEntries(Object.entries(patch).filter((kv): kv is [string, boolean] => typeof kv[1] === "boolean"));
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * `approval.status` of an allowed host security change carries Core's own receipt (the same
 * `{ok, error}` as security.configuration_applied): it settles a wait whose event was missed.
 */
function securityStatus(st: AppState, id: string, result: Obj | undefined, at: number): AppState {
  const receipt = isObj(result?.action_result) ? result.action_result : undefined;
  if (!receipt || st.security[id]?.state !== "awaiting") return st;
  return securityApplied(st, { ...receipt, approval_id: id }, at);
}

/** Give a waiting change its approval's expiry once the approval is known. */
function securityExpiry(st: AppState, a: Approval): AppState {
  const w = st.security[a.approval_id];
  if (!w || w.state !== "awaiting" || a.expiresAt === undefined || w.expiresAt === a.expiresAt) return st;
  return slice(st, "security", put(st.security, a.approval_id, { ...w, expiresAt: a.expiresAt }));
}

/**
 * A deny, expiry or cancel ends a wait: Core sends no configuration_applied for those. An allow
 * whose change failed carries `apply_error`; a clean allow is marked, as a phone gets no
 * configuration_applied and ends there.
 */
function securityResolved(st: AppState, id: string, decision: string | undefined, applyError: string | undefined, at: number): AppState {
  const w = st.security[id];
  if (!w || w.state !== "awaiting" || decision === undefined) return st;
  if (decision === "allow") {
    if (applyError) return slice(st, "security", put(st.security, id, { ...w, state: "failed", error: applyError, settledAt: at }));
    return w.allowed ? st : slice(st, "security", put(st.security, id, { ...w, allowed: true }));
  }
  return slice(st, "security", put(st.security, id, { ...w, state: "failed", error: decision, settledAt: at }));
}

function securityApplied(st: AppState, d: Obj, at: number): AppState {
  const id = str(d.approval_id);
  if (!id) return st;
  const prev = st.security[id];
  const ok = d.ok === true;
  const next: SecurityChange = { ...(prev ?? { approval_id: id, method: str(d.method) ?? "" }), state: ok ? "applied" : "failed", settledAt: at };
  const error = str(d.error);
  if (!ok && error) next.error = error;
  const receipt = str(d.receipt_error);
  if (receipt) next.receiptError = receipt;
  return slice(st, "security", put(st.security, id, next));
}

/** The person has seen how a change ended; returns `st` when there is nothing to mark. */
export function securitySeen(st: AppState, id: string): AppState {
  const w = st.security[id];
  if (!w || w.seen) return st;
  return slice(st, "security", put(st.security, id, { ...w, seen: true }));
}

// ── the reducer ──────────────────────────────────────────────────────────────

function onEvent(st: AppState, e: CoreEvent, at: number): AppState {
  const d = isObj(e.data) ? e.data : undefined;
  if (!d) return st;
  switch (e.event) {
    case "session.event":
      return sessionEvent(st, d, at);
    case "job.changed": {
      const job = toJob(d, at, st.jobs[str(d.id) ?? ""], true);
      return job ? slice(st, "jobs", put(st.jobs, job.id, job)) : st;
    }
    case "approval.requested": {
      const a = toApproval(st, d, at, st.approvals[str(d.approval_id) ?? ""]);
      return a ? securityExpiry(slice(st, "approvals", put(st.approvals, a.approval_id, a)), a) : st;
    }
    case "approval.resolved": {
      const id = str(d.approval_id);
      return id ? resolveApproval(st, id, str(d.decision) ?? "", str(d.by_device) ?? "", d, at) : st;
    }
    case "question.asked": {
      const q = toQuestion(st, d, at, st.questions[str(d.question_id) ?? ""]);
      return q ? slice(st, "questions", put(st.questions, q.question_id, q)) : st;
    }
    case "question.resolved": {
      const id = str(d.question_id);
      return id ? resolveQuestion(st, id, d, at) : st;
    }
    case "action.updated": {
      const a = toAction(d, at, st.actions[str(d.action_id) ?? ""]);
      return a ? slice(st, "actions", put(st.actions, a.action_id, a)) : st;
    }
    case "phone.call.changed": {
      const c = toCall(d, at);
      return c ? slice(st, "calls", put(st.calls, c.call_id, c)) : st;
    }
    case "security.configuration_applied":
      return securityApplied(st, d, at);
    case "file.offer":
      return fileOffer(st, d);
    default:
      return st;
  }
}

function onResult(st: AppState, method: string, params: unknown, result: unknown, at: number, scope?: string): AppState {
  switch (method) {
    case "session.history":
      return sessionHistory(st, params, result, at);
    case "session.cancel": {
      // Core took the stop; its final{cancelled} follows. Freeze the turn meanwhile.
      const sid = isObj(params) ? str(params.session_id) : undefined;
      const cur = sid ? st.sessions[sid] : undefined;
      if (!sid || !cur?.working || cur.stopping) return st;
      return slice(st, "sessions", put(st.sessions, sid, { ...cur, stopping: true }));
    }
    case "bots.list":
      return botsList(st, result);
    case "jobs.list":
      return jobsList(st, params, result, at);
    case "approval.pending":
      return approvalsPending(st, result, at);
    case "approval.list": {
      // Merge only: Core's approval.list covers ask/plan/install, not every kind.
      let rec = st.approvals;
      for (const x of listOf(result, "approvals")) {
        const a = toApproval(st, x, at, isObj(x) ? rec[str(x.approval_id) ?? ""] : undefined);
        if (a) rec = put(rec, a.approval_id, a);
      }
      return slice(st, "approvals", rec);
    }
    case "question.list":
      return questionList(st, params, result, at);
    case "approval.status": {
      // Read after a `stale` (S06): Core says how it ended. `pending` changes nothing, and so
      // does `unknown`: Core says that for a live kind it doesn't track (handleApprovalStatus).
      const r = isObj(result) ? result : undefined;
      const id = str(r?.approval_id);
      const decision = FINAL_STATES[str(r?.state) ?? ""];
      if (!id || !decision) return st;
      // An allowed host security change carries Core's receipt too (S12 review B2).
      return securityStatus(resolveApproval(st, id, decision, "", r, at), id, r, at);
    }
    case "approval.respond":
      return answerTaken(st, params, result);
    case "phone.calls.list":
      return callsList(st, result, at);
    default: {
      const wait = authorityWait(st, method, params, result, at, scope);
      return wait ? slice(st, "security", put(st.security, wait.approval_id, wait)) : st;
    }
  }
}

/** Managed action states that are over (ControlServerActions). */
const ACTION_ENDED: ReadonlySet<string> = new Set(["completed", "failed", "denied", "canceled", "cancelled", "expired", "uncertain"]);

/** Drop the oldest ended records past `max`; returns `rec` itself when under the cap. */
function capEnded<T>(rec: Record<string, T>, ended: (v: T) => boolean, time: (v: T) => number, max: number): Record<string, T> {
  const old = Object.entries(rec).filter(([, v]) => ended(v));
  if (old.length <= max) return rec;
  old.sort((a, b) => time(a[1]) - time(b[1]));
  const gone = new Set(old.slice(0, old.length - max).map(([k]) => k));
  return Object.fromEntries(Object.entries(rec).filter(([k]) => !gone.has(k)));
}

function capped(prev: AppState, next: AppState): AppState {
  let out = next;
  if (next.jobs !== prev.jobs) out = slice(out, "jobs", capEnded(next.jobs, (j) => !j.active, (j) => j.seenAt, KEEP.endedJobs));
  if (next.calls !== prev.calls) out = slice(out, "calls", capEnded(next.calls, (c) => c.state === "ended", (c) => c.seenAt, KEEP.endedCalls));
  if (next.security !== prev.security) out = slice(out, "security", capEnded(next.security, (c) => c.state !== "awaiting", (c) => c.settledAt ?? 0, KEEP.settledSecurity));
  if (next.resolved !== prev.resolved) out = slice(out, "resolved", capEnded(next.resolved, () => true, (r) => r.at, KEEP.resolvedApprovals));
  if (next.answered !== prev.answered) out = slice(out, "answered", capEnded(next.answered, () => true, (q) => q.at, KEEP.answeredQuestions));
  if (next.actions !== prev.actions) out = slice(out, "actions", capEnded(next.actions, (a) => ACTION_ENDED.has(a.status), (a) => a.seenAt, KEEP.endedActions));
  return out;
}

/** Pure: never mutates `st`; returns `st` itself when the input changes nothing. */
export function ingest(st: AppState, input: Input): AppState {
  const next = input.type === "event"
    ? onEvent(st, input.event, input.at)
    : onResult(st, input.method, input.params, input.result, input.at, input.scope);
  return next === st ? st : capped(st, next);
}

// ── the store ────────────────────────────────────────────────────────────────

export interface AppStore {
  data: AppState;
  ingest(input: Input): void;
  /** Feed an RPC result (a service calls this after `link.call`). */
  applyResult(method: string, params: unknown, result: unknown, scope?: string): void;
  /** Start taking a link's events; returns the stop function. */
  attach(link: { onEvent(fn: (e: CoreEvent) => void): () => void }): () => void;
  /** The person has seen how a held change ended (P06). */
  seenSecurity(id: string): void;
}

export function createAppStore(opts: { now?: () => number } = {}): StoreApi<AppStore> {
  const now = opts.now ?? Date.now;
  return createStore<AppStore>()((set, get) => ({
    data: emptyState(),
    ingest: (input) => {
      const prev = get().data;
      const data = ingest(prev, input);
      if (data !== prev) set({ data });
    },
    applyResult: (method, params, result, scope) => {
      get().ingest({ type: "rpc", method, params, result, at: now(), ...(scope ? { scope } : {}) });
    },
    attach: (link) =>
      link.onEvent((event) => {
        get().ingest({ type: "event", event, at: now() });
      }),
    seenSecurity: (id) => {
      const prev = get().data;
      const data = securitySeen(prev, id);
      if (data !== prev) set({ data });
    },
  }));
}
