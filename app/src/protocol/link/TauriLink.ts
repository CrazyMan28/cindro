/**
 * Contract A through the Tauri shell (ARCHITECTURE 9). Rust reads the admin key from Core's
 * config dir and holds the socket; this side only sends method names and params, and hears
 * events and link state back. Nothing secret ever crosses into the webview.
 */
import type { CoreError } from "../contractA/errors";
import type { OutboxItem, OutboxMessage } from "../outbox";
import { SubscriptionUnion, type SeqMap } from "../resume";
import { asCoreError, BaseLink, LINK_STATES, type CoreEvent, type LinkState, type Params } from "./CoreLink";
import { offlineSecure, type SendOutcome } from "./localResume";

export interface TauriIpc {
  invoke(cmd: string, args?: Record<string, unknown>): Promise<unknown>;
  listen(event: string, fn: (e: { payload: unknown }) => void): Promise<() => void>;
  /**
   * F12: a Tauri `Channel` whose messages are the raw binary frames Rust passes on (passed to
   * `link_frames`). Without it the link gets no frames.
   */
  channel?(onMessage: (data: ArrayBuffer) => void): unknown;
}

export const LINK_EVENT = "link://event";
export const LINK_STATE = "link://state";
/** F06: Rust's outbox items, sent on every change (src-tauri/src/link/outbox.rs). */
export const LINK_OUTBOX = "link://outbox";

function asItems(v: unknown): OutboxItem[] | undefined {
  return Array.isArray(v) ? (v as OutboxItem[]) : undefined;
}

function asOutcome(v: unknown, fallback: string): SendOutcome {
  const o = (v ?? {}) as { status?: unknown; request_id?: unknown };
  return {
    status: o.status === "sent" ? "sent" : "queued",
    request_id: typeof o.request_id === "string" ? o.request_id : fallback,
  };
}

/** What Rust sends on `link://state` and returns from `link_connect` (src-tauri/src/link/tauri_cmds.rs). */
export interface LinkStatePayload {
  state: LinkState;
  /** Set with `offline` while the Rust loop waits to reconnect. */
  retryInMs?: number;
  /** Reconnects scheduled since the link was last connected. */
  attempt?: number;
}

function asPayload(v: unknown): LinkStatePayload | undefined {
  const p = typeof v === "string" ? { state: v } : v;
  if (!p || typeof p !== "object") return undefined;
  const { state, retryInMs, attempt } = p as Record<string, unknown>;
  if (!LINK_STATES.includes(state as LinkState)) return undefined;
  return {
    state: state as LinkState,
    ...(typeof retryInMs === "number" ? { retryInMs } : {}),
    ...(typeof attempt === "number" ? { attempt } : {}),
  };
}

export class TauriLink extends BaseLink {
  private listening: Promise<void> | undefined;
  private opening: Promise<void> | undefined;
  /** Bumped by close(): an older connect must not change the state afterwards. */
  private generation = 0;
  /** Counts link://state events, so a newer event is never overwritten by an older reply. */
  private stateEvents = 0;
  private active = false;
  /** This window's watchers; Rust keeps one share per window and subscribes to the union. */
  private readonly watched = new SubscriptionUnion();
  private windowWatchers = 0;
  private seenToSend: SeqMap = {};
  private watchTimer: ReturnType<typeof setTimeout> | undefined;
  /** Rust does not have this window's union yet (a change, or a close that dropped its share). */
  private watchDirty = false;
  /** link_watch calls go one at a time, so Rust never applies an older union last. */
  private watchChain: Promise<void> = Promise.resolve();
  private items: OutboxItem[] = [];
  /** Counts outbox changes, so the first link_outbox snapshot never overwrites a newer one. */
  private outboxVersion = 0;
  private readonly outboxFns = new Set<(items: readonly OutboxItem[]) => void>();

  constructor(private readonly ipc: TauriIpc) {
    // The outbox and resume steps run in Rust (ARCHITECTURE 4.4).
    super(null);
    void this.listen().catch(() => undefined);
    const asked = this.outboxVersion;
    void this.ipc.invoke("link_outbox", {}).then(
      (v) => {
        const items = asItems(v);
        if (items && this.outboxVersion === asked) this.setItems(items);
      },
      () => undefined,
    );
  }

  override watchSessions(ids: readonly string[], seen?: SeqMap): () => void {
    const holder = `watch-${String(++this.windowWatchers)}`;
    if (seen) for (const [sid, seq] of Object.entries(seen)) this.seenToSend[sid] = Math.max(seq, this.seenToSend[sid] ?? seq);
    const changed = this.watched.set(holder, ids);
    if (changed || seen) this.scheduleWatch();
    return () => {
      if (this.watched.drop(holder)) this.scheduleWatch();
    };
  }

  /**
   * Watch changes in one tick coalesce into one link_watch of this window's union. While the
   * link is closed nothing is sent (a link_watch would hold the link in Rust); connect sends it.
   */
  private scheduleWatch() {
    this.watchDirty = true;
    if (!this.active || this.watchTimer !== undefined) return;
    this.watchTimer = setTimeout(() => {
      this.watchTimer = undefined;
      void this.flushWatch();
    }, 0);
  }

  /** Sends a pending watch change, after any link_watch still in flight; connect does this first. */
  private flushWatch(): Promise<void> {
    clearTimeout(this.watchTimer);
    this.watchTimer = undefined;
    const run = this.watchChain.then(async () => {
      if (!this.watchDirty || !this.active) return;
      this.watchDirty = false;
      const seen = this.seenToSend;
      this.seenToSend = {};
      await this.ipc.invoke("link_watch", { ids: this.watched.union(), seen }).catch(() => undefined);
    });
    this.watchChain = run;
    return run;
  }

  override async send(msg: OutboxMessage, opts: { secure?: boolean } = {}): Promise<SendOutcome> {
    const secure = opts.secure === true;
    if (secure && this.state !== "connected") throw offlineSecure(this.role);
    try {
      // Rust stamps the item with this window's IANA zone.
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      return asOutcome(await this.ipc.invoke("link_send", { msg, secure, timeZone }), "");
    } catch (e) {
      throw asCoreError(e, { role: this.role });
    }
  }

  override outbox(): readonly OutboxItem[] {
    return this.items.map((i) => ({ ...i }));
  }

  override onOutbox(fn: (items: readonly OutboxItem[]) => void): () => void {
    this.outboxFns.add(fn);
    return () => void this.outboxFns.delete(fn);
  }

  override async retrySend(requestId: string): Promise<void> {
    await this.ipc.invoke("link_outbox_retry", { requestId }).catch(() => undefined);
  }

  override discardSend(requestId: string): void {
    this.outboxVersion++;
    this.setItems(this.items.filter((i) => i.request_id !== requestId));
    void this.ipc.invoke("link_outbox_discard", { requestId }).catch(() => undefined);
  }

  private setItems(items: OutboxItem[]) {
    this.items = items;
    const copy = this.outbox();
    for (const fn of [...this.outboxFns]) fn(copy);
  }

  connect(): Promise<void> {
    if (this.state === "connected") return Promise.resolve();
    if (!this.opening) {
      const p = this.open();
      this.opening = p;
      const clear = () => {
        if (this.opening === p) this.opening = undefined;
      };
      p.then(clear, clear);
    }
    return this.opening;
  }

  /** Rust resets its backoff and tries at once when link_connect arrives during its loop. */
  retryNow(): Promise<void> {
    return this.connect();
  }

  close() {
    this.generation++;
    this.active = false;
    this.opening = undefined;
    clearTimeout(this.watchTimer);
    this.watchTimer = undefined;
    // Rust drops this window's share on link_close: the next connect sends the union again.
    if (this.watched.union().length > 0) this.watchDirty = true;
    void this.ipc.invoke("link_close", {}).catch(() => undefined);
    this.apply({ state: "idle" });
  }

  protected transmit(method: string, params: Params): Promise<unknown> {
    return this.ipc.invoke("link_call", { method, params });
  }

  /** Listens once for the link's lifetime; events are ignored while closed. */
  private listen(): Promise<void> {
    this.listening ??= Promise.all([
      this.ipc.listen(LINK_EVENT, (e) => {
        if (this.active) this.emitEvent(e.payload as CoreEvent);
      }),
      this.ipc.listen(LINK_STATE, (e) => {
        if (!this.active) return;
        const p = asPayload(e.payload);
        if (!p) return;
        this.stateEvents++;
        this.apply(p);
      }),
      // The outbox outlives a closed link, so its items are always taken.
      this.ipc.listen(LINK_OUTBOX, (e) => {
        const items = asItems(e.payload);
        if (!items) return;
        this.outboxVersion++;
        this.setItems(items);
      }),
    ]).then(() => undefined);
    return this.listening;
  }

  private async open(): Promise<void> {
    const gen = this.generation;
    const closed = (): CoreError => asCoreError({ code: "offline", message: "closed" });
    await this.listen();
    if (gen !== this.generation) throw closed();
    this.active = true;
    this.apply({ state: "connecting" });
    await this.flushWatch();
    if (gen !== this.generation) throw closed();
    await this.openFrames();
    if (gen !== this.generation) throw closed();
    const seen = this.stateEvents;
    let reply: unknown;
    try {
      reply = await this.ipc.invoke("link_connect", {});
    } catch (e) {
      if (gen !== this.generation) throw closed();
      // Rust says which state a refusal leaves the link in (offline, or the refused-key state).
      const state = asPayload((e as { state?: unknown } | undefined)?.state)?.state ?? "offline";
      if (this.stateEvents === seen) this.apply({ state });
      throw asCoreError(e);
    }
    if (gen !== this.generation) throw closed();
    // A link://state event since the invoke began is newer than this reply.
    if (this.stateEvents === seen) this.apply(asPayload(reply) ?? { state: "connected" });
  }

  /**
   * Gives Rust this window's frame channel; a window's close drops it there, so every open sends
   * it. Each message read is acked (`link_frames_ack`): Rust sends a window only a couple of
   * unread frames, and holds back the newest of each stream until the ack.
   */
  private async openFrames(): Promise<void> {
    if (!this.ipc.channel) return;
    const channel = this.ipc.channel((data) => {
      if (this.active) this.emitFrame(data);
      this.ipc.invoke("link_frames_ack").catch(() => undefined);
    });
    await this.ipc.invoke("link_frames", { channel }).catch(() => undefined);
  }

  private apply(p: LinkStatePayload) {
    const retrying = p.state === "offline" && p.retryInMs !== undefined;
    this.setRetry(p.state === "connected" || p.state === "idle" ? 0 : (p.attempt ?? this.attempt), retrying ? Date.now() + (p.retryInMs ?? 0) : undefined);
    this.setState(p.state);
  }
}
