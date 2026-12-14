/**
 * The sender (S05): every message you send from a chat, from the moment you press Send until
 * Core echoes it. It follows the outbox (F06), the store's rows and Core's queue rules
 * (`bubbles.ts`), one per app (per services), so it keeps going while you are on another page:
 * it watches the chats it has messages for, holds the next message of a busy chat until the one
 * before lands, and keeps held messages across a restart (localStorage, like the outbox file).
 */
import type { StoreApi } from "zustand/vanilla";
import type { CoreLink, OutboxItem } from "../protocol/link/CoreLink";
import type { AppStore } from "../store/ingest";
import { type BubbleImage, type Entry, imagesOf, mustHold, reconcileEchoes } from "./bubbles";
import { haptic } from "./haptics";

/** Held messages survive a restart under this key (the outbox keeps the rest). */
export const HELD_KEY = "cindro.composer.held";

export interface SenderSnapshot {
  entries: readonly Entry[];
  /** The outbox as last reported (failed items carry Core's reason). */
  items: readonly OutboxItem[];
}

type Storage = Pick<globalThis.Storage, "getItem" | "setItem" | "removeItem">;

const storageOf = (): Storage | undefined => {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
};

function readHeld(storage: Storage | undefined): Entry[] {
  try {
    const raw = storage?.getItem(HELD_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw) as unknown;
    if (!Array.isArray(list)) return [];
    return list.flatMap((v: unknown): Entry[] => {
      if (!v || typeof v !== "object") return [];
      const o = v as Record<string, unknown>;
      if (typeof o.id !== "string" || typeof o.sid !== "string" || typeof o.text !== "string") return [];
      const images = Array.isArray(o.images) ? imagesOf(o.images, "") : [];
      return [{ id: o.id, sid: o.sid, text: o.text, images, after: typeof o.after === "number" ? o.after : -1, fromChip: false, phase: "held", stopped: o.stopped === true, order: typeof o.order === "number" ? o.order : 0 }];
    });
  } catch {
    return [];
  }
}

export class Sender {
  private entries: Entry[];
  private items: readonly OutboxItem[];
  private snap: SenderSnapshot;
  private readonly fns = new Set<() => void>();
  /** Ids whose Delete is on its way through the outbox (gone = discarded, not accepted). */
  private readonly discarding = new Set<string>();
  private readonly failedSeen = new Set<string>();
  private order = 0;
  private unwatch: (() => void) | undefined;
  private watched = "";

  constructor(
    private readonly link: CoreLink,
    private readonly app: StoreApi<AppStore>,
    private readonly storage: Storage | undefined = storageOf(),
  ) {
    this.entries = readHeld(storage);
    this.order = this.entries.reduce((m, e) => Math.max(m, e.order), 0);
    this.items = link.outbox();
    for (const i of this.items) if (i.failed) this.failedSeen.add(i.request_id);
    this.adopt(this.items);
    this.snap = { entries: this.entries, items: this.items };
    link.onOutbox((items) => { this.onOutbox(items); });
    app.subscribe(() => { this.reconcile(); });
    link.onState(() => { this.reconcile(); });
    this.reconcile();
  }

  readonly subscribe = (fn: () => void): (() => void) => {
    this.fns.add(fn);
    return () => { this.fns.delete(fn); };
  };

  readonly snapshot = (): SenderSnapshot => this.snap;

  /** Sends now, or holds it while a message before it in this chat hasn't landed. Returns its id. */
  send(sid: string, text: string, images: readonly BubbleImage[], fromChip: boolean): string {
    haptic("send");
    const mine = this.entries.filter((e) => e.sid === sid);
    const entry: Entry = { id: crypto.randomUUID(), sid, text, images, after: this.lastSeq(sid), fromChip, phase: "held", stopped: false, order: ++this.order };
    this.entries = [...this.entries, entry];
    if (mustHold(mine, this.failedIds())) this.changed();
    else this.toOutbox(entry);
    return entry.id;
  }

  /** Retry: a refused message goes again with its request_id; a stopped one is sent anew. */
  retry(id: string): void {
    const e = this.entries.find((x) => x.id === id);
    if (!e) return;
    if (e.phase === "outbox") {
      void this.link.retrySend(id);
      return;
    }
    this.entries = this.entries.filter((x) => x.id !== id);
    this.send(e.sid, e.text, e.images, false);
  }

  /** Delete (or Hide, once sent): drops the message and its bubble. */
  remove(id: string): void {
    const e = this.entries.find((x) => x.id === id);
    if (!e) return;
    if (e.phase === "outbox") {
      this.discarding.add(id);
      this.link.discardSend(id);
      return;
    }
    this.entries = this.entries.filter((x) => x.id !== id);
    this.changed();
  }

  private lastSeq(sid: string): number {
    return this.app.getState().data.sessions[sid]?.lastSeq ?? -1;
  }

  private failedIds(): Set<string> {
    return new Set(this.items.filter((i) => i.failed).map((i) => i.request_id));
  }

  private toOutbox(entry: Entry) {
    this.entries = this.entries.map((e) => (e.id === entry.id ? { ...e, phase: "outbox" as const, after: this.lastSeq(e.sid) } : e));
    this.changed();
    const images = entry.images.map((i) => ({ mime: i.mime, b64: i.b64 }));
    const msg = { session_id: entry.sid, text: entry.text, client_message_id: entry.id, ...(images.length > 0 ? { images } : {}) };
    this.link.send(msg).catch(() => {
      // A refusal stays in the outbox (its bubble says why); anything else never got there.
      if (!this.link.outbox().some((i) => i.request_id === entry.id)) {
        this.entries = this.entries.filter((e) => e.id !== entry.id);
        this.changed();
      }
    });
  }

  /** Outbox items with no bubble yet: what a restart found waiting or refused. */
  private adopt(items: readonly OutboxItem[]) {
    const known = new Set(this.entries.map((e) => e.id));
    const fresh = items
      .filter((i) => !known.has(i.request_id))
      .map((i): Entry => ({ id: i.request_id, sid: i.session_id, text: i.text, images: imagesOf(i.images, ""), after: this.lastSeq(i.session_id), fromChip: false, phase: "outbox", stopped: false, order: 0 }));
    if (fresh.length > 0) this.entries = [...fresh, ...this.entries];
  }

  private onOutbox(items: readonly OutboxItem[]) {
    this.items = items;
    for (const i of items) {
      if (i.failed && !this.failedSeen.has(i.request_id)) {
        this.failedSeen.add(i.request_id);
        haptic("error");
      }
      if (!i.failed) this.failedSeen.delete(i.request_id);
    }
    const present = new Set(items.map((i) => i.request_id));
    this.entries = this.entries.flatMap((e) => {
      if (e.phase !== "outbox" || present.has(e.id)) return [e];
      // Gone from the outbox: deleted, or accepted by Core (now awaiting its echo).
      if (this.discarding.delete(e.id)) return [];
      return [{ ...e, phase: "sent" as const }];
    });
    this.adopt(items);
    this.changed();
    this.reconcile();
  }

  /** Echoes, stops and held messages that may go now, after any change. */
  private reconcile() {
    const sessions = this.app.getState().data.sessions;
    const offline = this.link.state !== "connected";
    let next = this.entries;
    const sids = [...new Set(next.map((e) => e.sid))];
    for (const sid of sids) {
      const view = sessions[sid];
      const rows = view?.rows ?? [];
      const lastSeq = view?.lastSeq ?? -1;
      // Nothing can be echoed while it waits offline: what arrives meanwhile is older.
      if (offline) next = next.map((e) => (e.sid === sid && e.phase === "outbox" && e.after < lastSeq ? { ...e, after: lastSeq } : e));
      const { echoed, stopped } = reconcileEchoes(next.filter((e) => e.sid === sid), rows);
      if (echoed.size > 0 || stopped.size > 0) {
        next = next.flatMap((e) => (echoed.has(e.id) ? [] : stopped.has(e.id) ? [{ ...e, stopped: true }] : [e]));
      }
    }
    if (next !== this.entries) {
      this.entries = next;
      this.changed();
    }
    this.release();
  }

  /** Sends the first held message of each chat whose message before it has landed. */
  private release() {
    const failed = this.failedIds();
    for (const sid of new Set(this.entries.map((e) => e.sid))) {
      const mine = this.entries.filter((e) => e.sid === sid);
      const first = mine.filter((e) => e.phase === "held" && !e.stopped).sort((a, b) => a.order - b.order)[0];
      if (!first) continue;
      if (mustHold(mine.filter((e) => e.id !== first.id && e.phase !== "held"), failed)) continue;
      this.toOutbox(first);
    }
  }

  private changed() {
    this.snap = { entries: this.entries, items: this.items };
    this.saveHeld();
    this.watch();
    for (const fn of [...this.fns]) fn();
  }

  private saveHeld() {
    const held = this.entries.filter((e) => e.phase === "held" || (e.stopped && e.phase !== "outbox"));
    try {
      if (held.length === 0) this.storage?.removeItem(HELD_KEY);
      else this.storage?.setItem(HELD_KEY, JSON.stringify(held.map((e) => ({ id: e.id, sid: e.sid, text: e.text, images: e.images.map((i) => ({ mime: i.mime, b64: i.b64 })), after: e.after, stopped: e.stopped, order: e.order }))));
    } catch {
      // Full or blocked storage: held messages still go out on this run.
    }
  }

  /** Keeps Core streaming the chats this has messages for, so echoes land off-screen too. */
  private watch() {
    const ids = [...new Set(this.entries.map((e) => e.sid))].sort();
    const key = ids.join("\n");
    if (key === this.watched) return;
    this.watched = key;
    const old = this.unwatch;
    this.unwatch = ids.length > 0 ? this.link.watchSessions(ids) : undefined;
    old?.();
  }
}

const senders = new WeakMap<StoreApi<AppStore>, Sender>();

/** The app's sender for this link and store (made on first use). */
export function senderFor(link: CoreLink, app: StoreApi<AppStore>): Sender {
  let s = senders.get(app);
  if (!s) {
    s = new Sender(link, app);
    senders.set(app, s);
  }
  return s;
}
