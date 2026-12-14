/**
 * Pending bubbles (S05): what you sent and Core hasn't echoed yet, as pure helpers the sender
 * (`sender.ts`) and the tests share.
 *
 * Core's queue rules (daemon ControlServer `sendToSession`, ControlServerJobs
 * `queueTalkerUserMessage`), which the app follows:
 * - An idle chat starts a turn with the message at once and echoes it as a user row.
 * - A talker's standing chat takes text while it works at once: the message is echoed straight
 *   away and joins the chat's event queue.
 * - Otherwise, while a turn runs (a talker's picture message too), Core holds ONE message per
 *   chat and echoes it when its turn starts. A busy non-talker standing chat refuses a second
 *   ("This conversation already has a queued message."); any other chat keeps only the newest.
 *   So the app sends the next message only once the one before has been echoed: until then it
 *   waits in the app (`held`), shown as "Will send after this step".
 * - Stop drops what Core held (`m_pendingTurns.remove`): the bubble says so, with Retry.
 * - A picture-only message is echoed as "Attached N image(s)".
 * - Admin `session.send` drops `client_message_id`, so an echo is matched by order and text
 *   (by `message_id` where Core sends one, as the device channel does). Only a send Core has
 *   accepted can match: one still in the outbox, waiting or refused, never does.
 */
import type { Row } from "../store/ingest";

export type BubbleStatus = "sending" | "waiting" | "queued" | "sent" | "failed" | "stopped";

/** A picture on its way: what the chip showed, and what goes to Core. */
export interface BubbleImage {
  name: string;
  mime: string;
  b64: string;
}

/** Where a message is: held in the app, in the outbox, or accepted by Core (awaiting its echo). */
export type Phase = "held" | "outbox" | "sent";

export interface Entry {
  /** The outbox request_id (= client_message_id). */
  id: string;
  sid: string;
  text: string;
  images: readonly BubbleImage[];
  /** The chat's last seq when it was sent (raised while offline): its echo comes after it. */
  after: number;
  /** A reply chip sent it: the chip morphs into the bubble (shared layout id). */
  fromChip: boolean;
  phase: Phase;
  /** Stop dropped it (or it was held when you stopped). */
  stopped: boolean;
  /** Send order, for the bubbles' order and echo matching. */
  order: number;
}

export interface LayoutKeyed { key: string; text: string; fromChip: boolean }

/** The bubble's layout id: only a reply chip's bubble shares one with its chip (by its text). */
export const bubbleLayoutId = (b: LayoutKeyed): string => (b.fromChip ? `reply:${b.text}` : `pending:${b.key}`);

/** How Core shows a picture-only message in the chat. */
export const attachedText = (n: number): string => `Attached ${String(n)} image(s)`;

const isUserMessage = (r: Row) => r.ev.kind === "message" && r.ev.role === "user";

/** Whether `row` is Core's echo of `e`: by message_id when the row has one, else by text. */
export function echoes(row: Row, e: Pick<Entry, "id" | "text" | "images">): boolean {
  if (!isUserMessage(row)) return false;
  const mid = row.ev.message_id;
  if (typeof mid === "string" && mid !== "") return mid === e.id;
  if (e.text === "" && e.images.length > 0) return row.ev.text === attachedText(e.images.length);
  return row.ev.text === e.text;
}

const isCancelledFinal = (r: Row) => r.ev.kind === "final" && r.ev.cancelled === true;

/**
 * Matches the chat's accepted sends to Core's echoes, in send order, each row once. Returns the
 * ids echoed, the ids a Stop dropped (a cancelled `final` after them with no echo), and the seq
 * each later send must now come after.
 */
export function reconcileEchoes(entries: readonly Entry[], rows: readonly Row[]): { echoed: Set<string>; stopped: Set<string>; floor: number } {
  const echoed = new Set<string>();
  const stopped = new Set<string>();
  const used = new Set<number>();
  let floor = -1;
  const ordered = [...entries].sort((a, b) => a.order - b.order);
  for (const e of ordered) {
    if (e.phase !== "sent" || e.stopped) continue;
    const after = Math.max(e.after, floor);
    const hit = rows.find((r) => r.seq > after && !used.has(r.seq) && echoes(r, e));
    if (hit) {
      used.add(hit.seq);
      echoed.add(e.id);
      floor = Math.max(floor, hit.seq);
    }
  }
  for (const e of ordered) {
    if (e.stopped || echoed.has(e.id) || e.phase === "outbox") continue;
    if (rows.some((r) => r.seq > e.after && isCancelledFinal(r))) stopped.add(e.id);
  }
  return { echoed, stopped, floor };
}

/** Whether a new message to this chat must wait in the app: one before it hasn't landed yet. */
export const mustHold = (entries: readonly Entry[], failed: ReadonlySet<string>): boolean =>
  entries.some((e) => !e.stopped && (e.phase !== "outbox" || !failed.has(e.id)));

/** What a bubble says. */
export function statusOf(e: Entry, ctx: { failed: boolean; connected: boolean; working: boolean }): BubbleStatus {
  if (e.stopped) return "stopped";
  if (e.phase === "held") return ctx.connected ? "queued" : "waiting";
  if (e.phase === "outbox") return ctx.failed ? "failed" : ctx.connected ? "sending" : "waiting";
  return ctx.working ? "queued" : "sent";
}

/** Core's refusal of a second held message, in plain words. */
export const ONE_QUEUED = "This conversation already has a queued message.";

/** Images an outbox item carries (`{mime,b64}`), for a bubble found after a restart. */
export function imagesOf(raw: readonly unknown[] | undefined, name: string): BubbleImage[] {
  const out: BubbleImage[] = [];
  for (const v of raw ?? []) {
    if (!v || typeof v !== "object") continue;
    const { mime, b64 } = v as { mime?: unknown; b64?: unknown };
    if (typeof mime === "string" && typeof b64 === "string") out.push({ name, mime, b64 });
  }
  return out;
}
