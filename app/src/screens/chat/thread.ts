/**
 * The chat thread's model (S04, DESIGN §6.5): Core's sequenced session events become the items
 * the thread draws. Pure; the Simple/Detailed rule is F08's `shows` (store/view.ts).
 */
import { pages } from "../../copy/strings";
import type { Row } from "../../store/ingest";
import { type DetailLevel, shows } from "../../store/view";

export type { Row };

/** Characters a message shows on screen; Copy still copies all of it (P.copy-button). */
export const MAX_SHOWN = 12_000;
/** Rows per history page, and the cap on each long field Core sends in a compact page. */
export const PAGE = 60;
export const MAX_FIELD_CHARS = 16_000;
/** Reply chips shown under a send_message (P.reply-chips). */
export const MAX_CHIPS = 4;

type Obj = Record<string, unknown>;

interface Base {
  key: string;
  seq: number;
}

export interface MessageItem extends Base {
  type: "message";
  role: string;
  text: string;
  full: string;
  truncated: boolean;
  chips: string[];
  aside: boolean;
  ts: number;
  /** What was streaming when the turn was stopped (Core keeps no copy): "Stopped here". */
  partial: boolean;
}
export interface ThinkingItem extends Base {
  type: "thinking";
  text: string;
  /** Core's time of the first chunk. */
  start: number;
  /**
   * The first chunk on this app's clock (its receipt time, or Core's time moved by the skew a
   * live row shows): the live counter counts from here, never from Core's clock.
   */
  startAt: number | undefined;
  /** Core's time of the latest chunk (a block that stopped counting freezes here). */
  last: number;
  /** When the next event came; undefined while the bot is still thinking. */
  end: number | undefined;
}
export interface ToolItem extends Base {
  type: "tool";
  callId: string;
  name: string;
  args: unknown;
  output: unknown;
  ok: boolean | undefined;
  /** The args as one line of JSON (or the text itself). */
  argsText: string;
  /** The output as shown: capped at MAX_SHOWN. */
  outputText: string;
  /** All of it, for Copy. */
  outputFull: string;
  truncated: boolean;
}
/** A `start_job` call (S07): the job card, a ghost until Core's job is known. */
export interface JobItem extends Base {
  type: "job";
  callId: string;
  title: string;
  /** From the call's result; undefined until it comes (the job's `job.changed` may come first). */
  jobId: string | undefined;
  /** The call failed, or its result named no job: the job didn't start. */
  failed: boolean;
  /** Core's words when it didn't start (its result text), if any. */
  reason: string | undefined;
  /** Its turn ended with no result: Core never made the job. */
  ended: boolean;
  /** When Core logged the call (its clock, as the job's `created` is). */
  at: number;
  /** It runs a coding agent on a laptop. */
  coding: boolean;
}
export interface CardItem extends Base {
  type: "card";
  cardId: string;
  cardType: string;
  title: string;
  spec: unknown;
}
export interface AttachmentItem extends Base {
  type: "attachment";
  fileId: string;
  name: string;
  mime: string;
  size: number | undefined;
  caption: string | undefined;
}
export interface DiffItem extends Base {
  type: "diff";
  path: string;
  added: number;
  removed: number;
  lines: string[];
}
export interface UsageItem extends Base {
  type: "usage";
  model: string | undefined;
  input: number | undefined;
  output: number | undefined;
}
export interface ErrorItem extends Base {
  type: "error";
  message: string;
}
export interface StoppedItem extends Base {
  type: "stopped";
}

export type Item = MessageItem | ThinkingItem | ToolItem | JobItem | CardItem | AttachmentItem | DiffItem | UsageItem | ErrorItem | StoppedItem;

const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** A tool's args or output as text: strings as they are, anything else as JSON. */
const asText = (v: unknown, pretty: boolean): string => {
  if (v === undefined || v === null) return "";
  if (typeof v === "string") return v;
  try {
    return JSON.stringify(v, null, pretty ? 2 : undefined);
  } catch {
    // A BigInt or a cycle: nothing JSON can say.
    return typeof v === "bigint" ? v.toString() : "";
  }
};

function setOutput(t: ToolItem, output: unknown): void {
  t.output = output;
  t.outputFull = asText(output, true);
  t.truncated = t.outputFull.length > MAX_SHOWN;
  t.outputText = t.truncated ? t.outputFull.slice(0, MAX_SHOWN) : t.outputFull;
}

function toolItem(key: string, seq: number, callId: string, ev: Obj): ToolItem {
  return {
    type: "tool", key, seq, callId, name: str(ev.name) ?? "", args: ev.args, output: undefined, ok: undefined,
    argsText: asText(ev.args, false), outputText: "", outputFull: "", truncated: false,
  };
}

/** Core's clock minus this app's, from the newest live row (undefined with no live row). */
function skewOf(rows: readonly Row[]): number | undefined {
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    if (r?.at !== undefined) return r.at - r.ts;
  }
  return undefined;
}

/** F08's kinds for the Simple/Detailed rule. */
const VIEW_KIND: Record<Item["type"], string> = {
  message: "message", thinking: "thinking", tool: "tool", job: "card", card: "card", attachment: "attachment",
  diff: "diff", usage: "usage", error: "error", stopped: "stopped",
};

export const visible = (item: Item, detail: DetailLevel): boolean =>
  shows({ id: item.key, kind: VIEW_KIND[item.type], aside: item.type === "message" && item.aside }, detail);

function diffItem(r: Row, ev: Obj): DiffItem {
  const text = str(ev.diff) ?? str(ev.patch) ?? "";
  const lines = text.split("\n").filter((l, i, all) => l !== "" || i < all.length - 1);
  let added = 0;
  let removed = 0;
  for (const l of lines) {
    if (l.startsWith("+") && !l.startsWith("+++")) added++;
    else if (l.startsWith("-") && !l.startsWith("---")) removed++;
  }
  return { type: "diff", key: `s${String(r.seq)}`, seq: r.seq, path: str(ev.path) ?? "", added, removed, lines };
}

/** The job id in start_job's result: `{job_id}`, or that object as JSON text. */
function jobIdOf(output: unknown): string | undefined {
  let o = output;
  if (typeof o === "string") {
    try {
      o = JSON.parse(o) as unknown;
    } catch {
      return undefined;
    }
  }
  return typeof o === "object" && o !== null ? str((o as Obj).job_id) || undefined : undefined;
}

function settleJob(j: JobItem, ev: Obj): void {
  const output = ev.output ?? ev.result;
  j.jobId = jobIdOf(output);
  j.failed = ev.ok === false || j.jobId === undefined;
  j.reason = j.failed && typeof output === "string" && output.trim() !== "" ? output.trim() : undefined;
}

/** Every item the rows make, before the Simple/Detailed filter. */
export function allItems(rows: readonly Row[], partials?: Readonly<Record<number, string>>): Item[] {
  const items: Item[] = [];
  const tools = new Map<string, ToolItem>();
  const jobs = new Map<string, JobItem>();
  /** This turn's start_job calls still waiting for their result. */
  let unsettled: JobItem[] = [];
  const asks = new Map<MessageItem, unknown>();
  const skew = skewOf(rows);
  let thinking: ThinkingItem | undefined;
  let usage: UsageItem | undefined;
  for (const r of rows) {
    const ev = r.ev;
    const kind = str(ev.kind);
    const key = `s${String(r.seq)}`;
    if (kind === "thinking") {
      if (thinking) {
        thinking.text += str(ev.text) ?? "";
        thinking.last = r.ts;
        thinking.end = undefined;
      } else {
        const startAt = r.at ?? (skew === undefined ? undefined : r.ts + skew);
        thinking = { type: "thinking", key, seq: r.seq, text: str(ev.text) ?? "", start: r.ts, startAt, last: r.ts, end: undefined };
        items.push(thinking);
      }
      continue;
    }
    if (thinking?.end === undefined && thinking) thinking.end = r.ts;
    switch (kind) {
      case "turn_started":
        thinking = undefined;
        usage = undefined;
        break;
      case "message": {
        const role = str(ev.role) ?? "";
        if (role !== "user" && role !== "assistant") break;
        // A model's raw CINDRO_CARD line is never shown (S11).
        const full = role === "assistant" ? stripCardLines(str(ev.text) ?? "") : (str(ev.text) ?? "");
        // A turn with no words (only tools, or only a card line) draws no bubble: an empty one would be a lone Copy (S06).
        if (!full.trim()) break;
        const m = message(key, r.seq, role, full, r.ts, ev.aside === true, false);
        items.push(m);
        if (role === "assistant" && ev.via === "send_message") asks.set(m, ev.suggested_replies);
        break;
      }
      case "tool_call": {
        // An empty id is no id: two calls must never share one.
        const callId = str(ev.call_id) || key;
        if (ev.name === "start_job") {
          const args = typeof ev.args === "object" && ev.args !== null ? (ev.args as Obj) : {};
          const j: JobItem = {
            type: "job", key, seq: r.seq, callId, title: str(args.title) ?? "", jobId: undefined, failed: false, reason: undefined, ended: false, at: r.ts,
            coding: typeof args.agent === "string" && args.agent !== "",
          };
          jobs.set(callId, j);
          unsettled.push(j);
          items.push(j);
          break;
        }
        const t = toolItem(key, r.seq, callId, ev);
        tools.set(callId, t);
        items.push(t);
        break;
      }
      case "tool_result": {
        const j = jobs.get(str(ev.call_id) ?? "");
        if (j) {
          settleJob(j, ev);
          unsettled = unsettled.filter((u) => u !== j);
          break;
        }
        const callId = str(ev.call_id) ?? "";
        let t = tools.get(callId);
        if (!t) {
          // Codex reports a finished tool as its result alone (name and args on it); the call may
          // also sit on a page not loaded yet.
          t = toolItem(key, r.seq, callId || key, ev);
          if (callId) tools.set(callId, t);
          items.push(t);
        }
        setOutput(t, ev.output ?? ev.result);
        t.ok = typeof ev.ok === "boolean" ? ev.ok : undefined;
        break;
      }
      case "chat_card":
        items.push({ type: "card", key, seq: r.seq, cardId: str(ev.card_id) ?? key, cardType: str(ev.card_type) ?? "", title: str(ev.title) ?? "", spec: ev.spec });
        break;
      case "attachment":
        items.push({ type: "attachment", key, seq: r.seq, fileId: str(ev.file_id) ?? "", name: str(ev.name) ?? "", mime: str(ev.mime) ?? "", size: num(ev.size), caption: str(ev.caption) });
        break;
      case "diff":
        items.push(diffItem(r, ev));
        break;
      case "usage": {
        // Only token counts are news; a rate-limit update is not. Codex reports on every
        // update, so a turn shows one usage row with its latest numbers.
        const input = num(ev.input_tokens);
        const output = num(ev.output_tokens);
        if (input === undefined && output === undefined) break;
        if (usage) {
          usage.input = input;
          usage.output = output;
          usage.model = str(ev.model) ?? usage.model;
        } else {
          usage = { type: "usage", key, seq: r.seq, model: str(ev.model), input, output };
          items.push(usage);
        }
        break;
      }
      case "error":
        items.push({ type: "error", key, seq: r.seq, message: str(ev.message) ?? "" });
        break;
      case "final": {
        thinking = undefined;
        for (const u of unsettled) u.ended = true;
        unsettled = [];
        usage = undefined;
        if (ev.cancelled !== true) break;
        const said = partials?.[r.seq];
        if (said) items.push(message(`p${String(r.seq)}`, r.seq, "assistant", said, r.ts, false, true));
        items.push({ type: "stopped", key, seq: r.seq });
        break;
      }
      default:
        break;
    }
  }
  placeChips(items, asks);
  return items;
}

function message(key: string, seq: number, role: string, full: string, ts: number, aside: boolean, partial: boolean): MessageItem {
  const truncated = full.length > MAX_SHOWN;
  return { type: "message", key, seq, role, full, ts, text: truncated ? full.slice(0, MAX_SHOWN) : full, truncated, chips: [], aside, partial };
}

/** Chips go on the latest assistant send_message, and only while no user message follows it. One pass. */
function placeChips(items: readonly Item[], asks: ReadonlyMap<MessageItem, unknown>): void {
  let ask: MessageItem | undefined;
  for (const i of items) {
    if (i.type !== "message") continue;
    if (i.role === "user") ask = undefined;
    else if (asks.has(i)) ask = i;
  }
  if (!ask) return;
  const replies = asks.get(ask);
  const list = Array.isArray(replies) ? replies.filter((x): x is string => typeof x === "string" && x !== "") : [];
  ask.chips = list.slice(0, MAX_CHIPS);
}

const CARD_LINE = /^\s*CINDRO_CARD\b.*$/;

/** A model's raw `CINDRO_CARD …` line is never shown (Core strips it too; S11). */
export function stripCardLines(text: string): string {
  if (!text.includes("CINDRO_CARD")) return text;
  return text.split("\n").filter((l) => !CARD_LINE.test(l)).join("\n").trim();
}

export function threadItems(rows: readonly Row[], opts: { detail: DetailLevel; partials?: Readonly<Record<number, string>> }): Item[] {
  return allItems(rows, opts.partials).filter((i) => visible(i, opts.detail));
}

/** "Thinking… 4s" while live, "Thought for 7s" once the next event came (never under 1s). */
export function thinkingLabel(t: { start: number; end: number | undefined }, now: number): string {
  const secs = Math.max(1, Math.floor(((t.end ?? now) - t.start) / 1000));
  return t.end === undefined ? pages.chat.thinking(secs) : pages.chat.thought(secs);
}

/** "2 KB", "3 MB", "512 B". */
export function fileSize(bytes: number): string {
  const { size } = pages.chat;
  if (bytes < 1024) return size.b(bytes);
  if (bytes < 1024 * 1024) return size.kb(Math.round(bytes / 1024));
  return size.mb(String(Math.round((bytes / (1024 * 1024)) * 10) / 10));
}

// A type (not an interface) so it passes as Core's open params record.
export type HistoryParams = {
  session_id: string;
  compact: true;
  limit: number;
  max_field_chars: number;
  before_seq?: number;
};

/** The latest page first, then a page before the oldest row held. */
export function historyParams(sessionId: string, beforeSeq?: number): HistoryParams {
  const p: HistoryParams = { session_id: sessionId, compact: true, limit: PAGE, max_field_chars: MAX_FIELD_CHARS };
  if (beforeSeq !== undefined) p.before_seq = beforeSeq;
  return p;
}

/** The key of the item at `index`, to keep it in view across a Simple/Detailed switch. */
export function anchorKey(items: readonly Item[], index: number): string | undefined {
  return items[index]?.key;
}

const seqOf = (key: string) => Number(key.slice(1));

/** Where the anchor is now: its own index, or the nearest earlier item still shown. */
export function restoreAnchor(items: readonly Item[], key: string): number {
  const exact = items.findIndex((i) => i.key === key);
  if (exact >= 0) return exact;
  const seq = seqOf(key);
  let best = 0;
  items.forEach((i, n) => { if (i.seq <= seq) best = n; });
  return best;
}

/**
 * The model actually running: the last turn's reported model, else the session's. After a brain
 * switch made here (`switched`), the switch is what was asked, and usage rows from before it are
 * the old model's, so they no longer count.
 */
export function runningModel(
  rows: readonly Row[],
  sessionModel: string | undefined,
  switched?: { model: string; after: number },
): { model: string | undefined; instead: string | undefined } {
  const last = rows.at(-1)?.seq ?? -1;
  const asked = switched && last <= switched.after ? switched.model : sessionModel;
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    const ev = r?.ev;
    if (switched && r && r.seq <= switched.after) break;
    if (ev?.kind === "usage" && typeof ev.model === "string" && ev.model) {
      return { model: ev.model, instead: asked && asked !== ev.model ? asked : undefined };
    }
  }
  return { model: asked, instead: undefined };
}

/** Your last message in the chat (Up in an empty composer brings it back to edit). */
export function lastUserText(rows: readonly Row[]): string | undefined {
  for (let i = rows.length - 1; i >= 0; i--) {
    const ev = rows[i]?.ev;
    if (ev?.kind === "message" && ev.role === "user" && typeof ev.text === "string") return ev.text;
  }
  return undefined;
}

/**
 * Where Core's held messages start (S05, DESIGN §6.5 "Will send after this step"): the running
 * turn's `turn_started` seq. Core records a message sent mid-turn at once but holds it until that
 * turn's `final`; your rows after this seq wait for the next turn. Undefined when no turn runs.
 */
export function heldAfter(rows: readonly Row[], working: boolean): number | undefined {
  if (!working) return undefined;
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    if (r?.ev.kind === "final") return undefined;
    if (r?.ev.kind === "turn_started") return r.seq;
  }
  return undefined;
}
