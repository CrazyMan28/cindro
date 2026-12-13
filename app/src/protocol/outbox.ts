/**
 * The outbox (ARCHITECTURE 4.4, FEATURES C.offline-outbox): messages typed while Core is away,
 * kept in order with their request_id so each one reaches Core exactly once. The resume cursor
 * is saved in the same file. Rust keeps the same file shape (src-tauri/src/link/outbox.rs) and
 * both run tests/vectors/outbox.json.
 */
import { newRequestId } from "./requestId";
import { Cursor, type SeqMap } from "./resume";

export interface OutboxMessage {
  session_id: string;
  text: string;
  images?: unknown[];
  /**
   * The chat bubble's id, when it is a lowercase UUID: it becomes the item's request_id too.
   * Core's device channel honours client_message_id only when it equals request_id (and admin
   * session.send ignores it), so anything else is not sent; the returned request_id is the id.
   */
  client_message_id?: string;
}

/** What Core's device channel accepts as a client_message_id (DeviceServer devSessionSend). */
export const MESSAGE_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** The request_id (and client_message_id) of a message: the caller's UUID, else a fresh one. */
export const messageId = (given: string | undefined, fresh: () => string): string =>
  given !== undefined && MESSAGE_ID.test(given) ? given : fresh();

export interface OutboxItem {
  request_id: string;
  /** Always equal to request_id. */
  client_message_id: string;
  session_id: string;
  text: string;
  images?: unknown[];
  /** IANA zone the user typed in. */
  time_zone: string;
  /** Epoch ms. */
  queued_at: number;
  /** Core refused it for good; the bubble offers Retry and Delete. */
  failed?: { code: string; message: string };
}

/** What session.send answered. */
export type SendReply = { ok: true; result: unknown } | { ok: false; code: string; message?: string };
export type SendClass = "sent" | "retry" | "failed";

/** Codes that mean "not now": keep the item, stop the flush, try again later. */
const RETRY = new Set(["offline", "timeout", "in_progress", "unavailable", "desktop_busy"]);

export function classifySend(reply: SendReply): SendClass {
  if (reply.ok) return "sent";
  return RETRY.has(reply.code) ? "retry" : "failed";
}

/** Where the outbox file lives: localStorage in a browser, memory in tests. */
export interface OutboxStore {
  load(): unknown;
  save(file: unknown): void;
}

export function memoryStore(initial?: unknown): OutboxStore {
  let file = initial;
  return {
    load: () => file,
    save: (f) => {
      file = structuredClone(f);
    },
  };
}

export function browserStore(key: string, storage: Pick<Storage, "getItem" | "setItem">): OutboxStore {
  return {
    load() {
      const raw = storage.getItem(key);
      if (raw === null) return undefined;
      try {
        return JSON.parse(raw) as unknown;
      } catch {
        return undefined;
      }
    },
    save(f) {
      try {
        storage.setItem(key, JSON.stringify(f));
      } catch {
        // Full or blocked storage: the outbox still works for this run.
      }
    },
  };
}

export interface OutboxFile {
  version: 1;
  items: OutboxItem[];
  last_seq: SeqMap;
  gseq?: number;
}

const isStr = (v: unknown): v is string => typeof v === "string";

function asItem(v: unknown): OutboxItem | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  if (!isStr(o.request_id) || !isStr(o.client_message_id) || !isStr(o.session_id) || !isStr(o.text) || !isStr(o.time_zone)) return undefined;
  if (typeof o.queued_at !== "number") return undefined;
  const item: OutboxItem = {
    request_id: o.request_id,
    client_message_id: o.client_message_id,
    session_id: o.session_id,
    text: o.text,
    time_zone: o.time_zone,
    queued_at: o.queued_at,
  };
  if (Array.isArray(o.images)) item.images = o.images as unknown[];
  const f = o.failed as Record<string, unknown> | undefined;
  if (f && typeof f === "object" && isStr(f.code)) item.failed = { code: f.code, message: isStr(f.message) ? f.message : "" };
  return item;
}

function readFile(v: unknown): { items: OutboxItem[]; lastSeq: SeqMap; gseq?: number } {
  if (!v || typeof v !== "object") return { items: [], lastSeq: {} };
  const o = v as Record<string, unknown>;
  if (o.version !== 1) return { items: [], lastSeq: {} };
  const items = Array.isArray(o.items) ? o.items.map(asItem).filter((i): i is OutboxItem => i !== undefined) : [];
  const lastSeq: SeqMap = {};
  if (o.last_seq && typeof o.last_seq === "object") {
    for (const [k, s] of Object.entries(o.last_seq as Record<string, unknown>)) if (typeof s === "number") lastSeq[k] = s;
  }
  return typeof o.gseq === "number" ? { items, lastSeq, gseq: o.gseq } : { items, lastSeq };
}

export interface OutboxOpts {
  /** How long a cursor move waits before it is saved (items are saved at once). */
  saveDelayMs?: number;
  now?: () => number;
  timeZone?: () => string;
  newId?: () => string;
}

export interface FlushResult {
  sent: OutboxItem[];
  failed: OutboxItem[];
  /** The retryable code that stopped the flush, if one did. */
  stopped?: string;
}

/** How long a cursor move waits before the file is written: one write per burst of events. */
export const CURSOR_SAVE_MS = 1000;

const localZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return "UTC";
  }
};

export class Outbox {
  readonly cursor: Cursor;
  private list: OutboxItem[];
  private readonly fns = new Set<(items: readonly OutboxItem[]) => void>();
  private chain: Promise<unknown> = Promise.resolve();
  private readonly now: () => number;
  private readonly zone: () => string;
  private readonly newId: () => string;
  private readonly saveDelay: number;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly store: OutboxStore,
    opts: OutboxOpts = {},
  ) {
    this.now = opts.now ?? Date.now;
    this.zone = opts.timeZone ?? localZone;
    this.newId = opts.newId ?? (() => newRequestId());
    this.saveDelay = opts.saveDelayMs ?? CURSOR_SAVE_MS;
    let file: ReturnType<typeof readFile>;
    try {
      file = readFile(store.load());
    } catch {
      file = { items: [], lastSeq: {} };
    }
    this.list = file.items;
    this.cursor = new Cursor(file.lastSeq, file.gseq);
    // A cursor move is saved after a short wait (one write per burst of events); an item
    // change is saved at once and takes any pending cursor move with it.
    this.cursor.onChange(() => { this.scheduleSave(); });
  }

  /** Writes a pending cursor save now (the link stops or drops). */
  flushSaves() {
    if (this.saveTimer !== undefined) this.save();
  }

  private scheduleSave() {
    if (this.saveTimer !== undefined) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = undefined;
      this.save();
    }, this.saveDelay);
  }

  /** The IANA zone messages are stamped with (secure sends too, which are never kept). */
  timeZone(): string {
    return this.zone();
  }

  items(): OutboxItem[] {
    return this.list.map((i) => ({ ...i }));
  }

  /** Appends a message; the same client_message_id twice gives back the item already kept. */
  enqueue(msg: OutboxMessage): OutboxItem {
    const id = messageId(msg.client_message_id, this.newId);
    const kept = this.list.find((i) => i.request_id === id);
    if (kept) return { ...kept };
    const item: OutboxItem = {
      request_id: id,
      client_message_id: id,
      session_id: msg.session_id,
      text: msg.text,
      time_zone: this.zone(),
      queued_at: this.now(),
    };
    if (msg.images !== undefined) item.images = msg.images;
    this.list.push(item);
    this.changed();
    return { ...item };
  }

  /**
   * Sends every waiting item in order, one at a time; a second flush waits for the first. A
   * retryable reply stops it (the rest keep their order); a final error marks that item failed
   * and goes on. Failed items stay until retry() or discard().
   */
  flush(send: (item: OutboxItem) => Promise<SendReply>): Promise<FlushResult> {
    const run = this.chain.then(() => this.flushNow(send));
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async flushNow(send: (item: OutboxItem) => Promise<SendReply>): Promise<FlushResult> {
    const out: FlushResult = { sent: [], failed: [] };
    for (;;) {
      const item = this.list.find((i) => !i.failed);
      if (!item) return out;
      let reply: SendReply;
      try {
        reply = await send({ ...item });
      } catch (e) {
        const code = e && typeof e === "object" && isStr((e as { code?: unknown }).code) ? (e as { code: string }).code : "offline";
        reply = { ok: false, code };
      }
      if (!this.list.includes(item)) continue; // discarded while it was in flight
      const verdict = classifySend(reply);
      if (verdict === "sent") {
        this.list = this.list.filter((i) => i !== item);
        out.sent.push({ ...item });
        this.changed();
        continue;
      }
      if (reply.ok) return out; // unreachable: an ok reply is always sent
      if (verdict === "retry") {
        out.stopped = reply.code;
        return out;
      }
      item.failed = { code: reply.code, message: reply.message ?? "" };
      out.failed.push({ ...item });
      this.changed();
    }
  }

  /** Clears a failure so the next flush sends it again; false for an unknown id. */
  retry(requestId: string): boolean {
    const item = this.list.find((i) => i.request_id === requestId);
    if (!item) return false;
    if (item.failed) {
      delete item.failed;
      this.changed();
    }
    return true;
  }

  discard(requestId: string): boolean {
    const before = this.list.length;
    this.list = this.list.filter((i) => i.request_id !== requestId);
    if (this.list.length === before) return false;
    this.changed();
    return true;
  }

  onChange(fn: (items: readonly OutboxItem[]) => void): () => void {
    this.fns.add(fn);
    return () => void this.fns.delete(fn);
  }

  private changed() {
    this.save();
    const items = this.items();
    for (const fn of [...this.fns]) fn(items);
  }

  private save() {
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    const file: OutboxFile = { version: 1, items: this.list, last_seq: this.cursor.lastSeq() };
    const g = this.cursor.gseq;
    this.store.save(g === undefined ? file : { ...file, gseq: g });
  }
}
