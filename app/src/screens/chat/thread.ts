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

const SKILL_INVOKED = /^\[SKILL INVOKED\] The user ran the "([^"\n]*)" skill\./;
/**
 * Core's `skills.invoke` message, sent as the person's words (Use now, /skill). It holds the
 * skill's folder on Core's computer and its whole text, so the chat shows only which skill ran.
 */
export function usedSkillWords(text: string): string | undefined {
  const m = SKILL_INVOKED.exec(text);
  if (!m) return undefined;
  const first = text.split("\n", 1)[0] ?? "";
  const args = / with args: (.*)\.$/.exec(first)?.[1]?.trim() ?? "";
  return pages.chat.usedSkill(m[1] ?? "", args);
}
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
}
export interface ThinkingItem extends Base {
  type: "thinking";
  text: string;
  start: number;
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
export function allItems(rows: readonly Row[]): Item[] {
  const items: Item[] = [];
  const tools = new Map<string, ToolItem>();
  const jobs = new Map<string, JobItem>();
  let thinking: ThinkingItem | undefined;
  for (const r of rows) {
    const ev = r.ev;
    const kind = str(ev.kind);
    const key = `s${String(r.seq)}`;
    if (kind === "thinking") {
      if (thinking) {
        thinking.text += str(ev.text) ?? "";
        thinking.end = undefined;
      } else {
        thinking = { type: "thinking", key, seq: r.seq, text: str(ev.text) ?? "", start: r.ts, end: undefined };
        items.push(thinking);
      }
      continue;
    }
    if (thinking?.end === undefined && thinking) thinking.end = r.ts;
    switch (kind) {
      case "turn_started":
        thinking = undefined;
        break;
      case "message": {
        const role = str(ev.role) ?? "";
        if (role !== "user" && role !== "assistant") break;
        const said = str(ev.text) ?? "";
        const full = role === "assistant" ? stripCardLines(said) : (usedSkillWords(said) ?? said);
        if (role === "assistant" && !full && str(ev.text)) break;
        items.push({
          type: "message", key, seq: r.seq, role, full, ts: r.ts,
          text: full.length > MAX_SHOWN ? full.slice(0, MAX_SHOWN) : full,
          truncated: full.length > MAX_SHOWN,
          chips: [],
          aside: ev.aside === true,
        });
        break;
      }
      case "tool_call": {
        const callId = str(ev.call_id) ?? key;
        if (ev.name === "start_job") {
          const args = typeof ev.args === "object" && ev.args !== null ? (ev.args as Obj) : {};
          const j: JobItem = { type: "job", key, seq: r.seq, callId, title: str(args.title) ?? "", jobId: undefined, failed: false, reason: undefined, coding: typeof args.agent === "string" && args.agent !== "" };
          jobs.set(callId, j);
          items.push(j);
          break;
        }
        const t: ToolItem = { type: "tool", key, seq: r.seq, callId, name: str(ev.name) ?? "", args: ev.args, output: undefined, ok: undefined };
        tools.set(callId, t);
        items.push(t);
        break;
      }
      case "tool_result": {
        const j = jobs.get(str(ev.call_id) ?? "");
        if (j) {
          settleJob(j, ev);
          break;
        }
        const t = tools.get(str(ev.call_id) ?? "");
        if (!t) break;
        t.output = ev.output ?? ev.result;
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
      case "usage":
        items.push({ type: "usage", key, seq: r.seq, model: str(ev.model), input: num(ev.input_tokens), output: num(ev.output_tokens) });
        break;
      case "error":
        items.push({ type: "error", key, seq: r.seq, message: str(ev.message) ?? "" });
        break;
      case "final":
        thinking = undefined;
        if (ev.cancelled === true) items.push({ type: "stopped", key, seq: r.seq });
        break;
      default:
        break;
    }
  }
  placeChips(items, rows);
  return items;
}

/** Chips go on the latest assistant send_message, and only while no user message follows it. */
function placeChips(items: Item[], rows: readonly Row[]): void {
  let ask: MessageItem | undefined;
  for (const i of items) {
    if (i.type !== "message") continue;
    if (i.role === "user") ask = undefined;
    else if (rows.find((r) => r.seq === i.seq)?.ev.via === "send_message") ask = i;
  }
  if (!ask) return;
  const at = ask.seq;
  const ev = rows.find((r) => r.seq === at)?.ev;
  const replies = Array.isArray(ev?.suggested_replies) ? ev.suggested_replies.filter((x): x is string => typeof x === "string" && x !== "") : [];
  ask.chips = replies.slice(0, MAX_CHIPS);
}

const CARD_LINE = /^\s*CINDRO_CARD\b.*$/;

/** A model's raw `CINDRO_CARD …` line is never shown (Core strips it too; S11). */
export function stripCardLines(text: string): string {
  if (!text.includes("CINDRO_CARD")) return text;
  return text.split("\n").filter((l) => !CARD_LINE.test(l)).join("\n").trim();
}

export function threadItems(rows: readonly Row[], opts: { detail: DetailLevel }): Item[] {
  return allItems(rows).filter((i) => visible(i, opts.detail));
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

/** The model actually running: the last turn's reported model, else the session's. */
export function runningModel(rows: readonly Row[], asked: string | undefined): { model: string | undefined; instead: string | undefined } {
  for (let i = rows.length - 1; i >= 0; i--) {
    const ev = rows[i]?.ev;
    if (ev?.kind === "usage" && typeof ev.model === "string" && ev.model) {
      return { model: ev.model, instead: asked && asked !== ev.model ? asked : undefined };
    }
  }
  return { model: asked, instead: undefined };
}
