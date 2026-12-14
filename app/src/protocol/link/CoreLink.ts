/**
 * The app's one way to talk to Cindro Core (ARCHITECTURE 3). Three transports share this base:
 * WsLink (browser and dev), TauriLink (desktop and Android, where Rust holds the admin key) and
 * FakeLink (tests and the gallery). The base owns everything that must behave the same on all
 * of them: offline refusal, request_id, in_progress retries, timeouts, late replies, result
 * checks, events and diagnostics. A transport only moves one request and its reply.
 */
import { CoreError, OfflineError, ShapeError, TimeoutError, toCoreError, type CopyOpts, type LinkRole } from "../contractA/errors";
import { memoryStore, type OutboxItem, type OutboxMessage, type OutboxStore } from "../outbox";
import type { SeqMap } from "../resume";
import { LocalResume, offlineSecure, type SendOutcome } from "./localResume";
import type { Capabilities } from "../contractC/capabilities";
import type { TierGate } from "../contractC/tierGate";
import "../contractA/methods";
import { methodDef, methodMeta, type MethodName, type ParamsOf, type ResultOf } from "../contractA/registry";
import { newRequestId } from "../requestId";
import { timeoutFor } from "../timeouts";
import { splitFrame, type BinaryFrame, type FrameError } from "../frames/binaryFrame";

export type { BinaryFrame, FrameError, LinkRole, OutboxItem, OutboxMessage, OutboxStore, SendOutcome };

export type LinkState = "idle" | "connecting" | "connected" | "offline" | "no_token" | "blocked";
export const LINK_STATES: readonly LinkState[] = ["idle", "connecting", "connected", "offline", "no_token", "blocked"];

export interface CoreEvent {
  event: string;
  data: unknown;
  /** Set on events re-emitted from events.since (the global event log's position). */
  gseq?: number;
}

export type Diagnostic =
  | { kind: "late"; method: string }
  /** A frame that is not Contract A: redacted JSON, or only its length when it is not JSON. */
  | { kind: "bad_frame"; text: string }
  /** An events() reader fell behind and the oldest queued event was dropped. */
  | { kind: "dropped"; event: string }
  /** A binary frame that did not split (F12, FEATURES X7); never its bytes. */
  | { kind: "frame_dropped"; reason: FrameError }
  | { kind: "bad_request"; message: string }
  | { kind: "shape"; method: string; message: string };

export interface CallOpts {
  /** Overrides the method's timeout. `null` waits forever. */
  timeoutMs?: number | null;
  /** Sent as params.request_id; retries reuse it (FEATURES X4). */
  requestId?: string;
  /** What the phone's fingerprint prompt says for a biometric-tier call (TierGate). Defaults to the method. */
  reason?: string;
  /**
   * A secure call (ARCHITECTURE 9): its params must never be recorded. The links themselves
   * keep no params; anything that records calls (outbox, recorders, devtools) must skip it.
   */
  secure?: boolean;
}

export type Params = Record<string, unknown>;

export interface CoreLink {
  readonly state: LinkState;
  /** `admin` for the admin app (Contract A); `client` or `phone` for a paired device (Contract C). */
  readonly role: LinkRole;
  /** The server's capability map from the last auth ack; `null` for an admin link. */
  readonly capabilities: Capabilities | null;
  /** When the next automatic reconnect runs (epoch ms), or undefined when none is scheduled. */
  readonly nextRetryAt: number | undefined;
  /** Reconnects scheduled since the link was last connected (0 while connected or idle). */
  readonly attempt: number;
  /** Why a device link is `blocked` (`fp_mismatch`, `revoked`, `not_paired`, …); undefined otherwise. */
  readonly blockedReason: string | undefined;
  /** Resolves once connected; rejects with a CoreError (`offline`, `no_token`, `no_admin_key`…). */
  connect(): Promise<void>;
  /** The user pressed Retry: reconnect now and start the backoff over. */
  retryNow(): Promise<void>;
  close(): void;
  call<M extends MethodName>(method: M, params: ParamsOf<M>, opts?: CallOpts): Promise<ResultOf<M>>;
  callRaw(method: string, params?: Params, opts?: CallOpts): Promise<unknown>;
  onState(fn: (s: LinkState) => void): () => void;
  onEvent(fn: (e: CoreEvent) => void): () => void;
  events(): AsyncIterable<CoreEvent>;
  onDiagnostic(fn: (d: Diagnostic) => void): () => void;
  /** F12 (ARCHITECTURE 4.5): binary frames, already split; `desktop.watch` and the mirror send them. */
  onFrame(fn: (f: BinaryFrame) => void): () => void;
  /** Delays between in_progress retries; one more attempt than delays. */
  setRetryDelays(ms: readonly number[]): void;
  /**
   * F06 (ARCHITECTURE 4.4): one caller's share of the watched sessions. Core is subscribed to
   * the union of every share. `seen` is what the caller already holds (a loaded session.history
   * page, -1 for none): the cursor is set there and Core is asked again to replay after it, even
   * when the union is unchanged, so nothing that landed before the watch is lost (S04).
   */
  watchSessions(ids: readonly string[], seen?: SeqMap): () => void;
  /**
   * session.send through the outbox: `sent` when Core took it, `queued` when it waits for the
   * next connect. Rejects with Core's CoreError when Core refuses it for good; the item then
   * waits as failed until retrySend or discardSend. `secure` is never queued (offline_secure).
   */
  send(msg: OutboxMessage, opts?: { secure?: boolean }): Promise<SendOutcome>;
  outbox(): readonly OutboxItem[];
  onOutbox(fn: (items: readonly OutboxItem[]) => void): () => void;
  retrySend(requestId: string): Promise<void>;
  discardSend(requestId: string): void;
}

export interface LinkOpts {
  /** Where the outbox and resume cursor are kept. Defaults to memory. */
  outbox?: OutboxStore;
}

/** 250 ms doubling to 2 s: five attempts in all (FEATURES X4). */
export const IN_PROGRESS_DELAYS = [250, 500, 1000, 2000] as const;
const EVENT_QUEUE_MAX = 1000;
/** Core ignores a longer request_id (ControlServer), so a retry could run twice: refuse it here. */
export const REQUEST_ID_MAX = 128;
/** Results are checked loudly in dev and test builds; production logs a diagnostic instead. */
const STRICT = import.meta.env.DEV || import.meta.env.MODE === "test";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function listeners<T>() {
  const set = new Set<(v: T) => void>();
  return {
    add(fn: (v: T) => void) {
      set.add(fn);
      return () => void set.delete(fn);
    },
    emit(v: T) {
      for (const fn of [...set]) fn(v);
    },
  };
}

/** Normalises whatever a transport rejected with into the app's errors: always a CoreError. */
export function asCoreError(e: unknown, opts: CopyOpts = {}): CoreError {
  if (e instanceof CoreError) return e;
  // Tauri rejects with the command's serialized error: `{code, message, state?}`.
  if (e && typeof e === "object" && typeof (e as { code?: unknown }).code === "string") {
    const { code, message } = e as { code: string; message?: unknown };
    if (code === "offline") return new OfflineError();
    return toCoreError({ code, message: typeof message === "string" ? message : "" }, opts);
  }
  if (e instanceof Error) return new CoreError("unknown", e.message, opts);
  return new CoreError("unknown", typeof e === "string" ? e : "", opts);
}

export abstract class BaseLink implements CoreLink {
  private current: LinkState = "idle";
  private readonly states = listeners<LinkState>();
  private readonly eventFns = listeners<CoreEvent>();
  private readonly diagFns = listeners<Diagnostic>();
  private readonly frameFns = listeners<BinaryFrame>();
  private retryDelays: readonly number[] = IN_PROGRESS_DELAYS;
  private retryAt: number | undefined;
  private attempts = 0;
  private watchers = 0;
  /** The TS outbox and resume steps; null where they run elsewhere (TauriLink: in Rust). */
  protected readonly local: LocalResume | null;

  constructor(opts: LinkOpts | null = {}) {
    this.local =
      opts === null
        ? null
        : new LocalResume(opts.outbox ?? memoryStore(), {
            call: (method, params, o) => this.callRaw(method, params, o),
            emit: (e) => { this.eventFns.emit(e); },
            connected: () => this.current === "connected",
            role: () => this.role,
          });
  }

  get state(): LinkState {
    return this.current;
  }
  get nextRetryAt(): number | undefined {
    return this.retryAt;
  }
  get attempt(): number {
    return this.attempts;
  }
  /** An admin link unless a transport speaks as a paired device. */
  get role(): LinkRole {
    return "admin";
  }
  get capabilities(): Capabilities | null {
    return null;
  }
  /** Only a device link is blocked for a reason (S01: the pill opens Connect with it). */
  get blockedReason(): string | undefined {
    return undefined;
  }
  /** The TierGate a device link runs before every call; an admin link has none. */
  protected get gate(): TierGate | null {
    return null;
  }

  abstract connect(): Promise<void>;
  abstract retryNow(): Promise<void>;
  abstract close(): void;
  /**
   * Sends one request; resolves with the result or rejects with an error (`{code, message}` is
   * fine). `signal` aborts when the caller stops waiting (a timeout), so the transport can forget it.
   */
  protected abstract transmit(method: string, params: Params, signal: AbortSignal): Promise<unknown>;

  /** Records the scheduled reconnect; call before the state change that announces it. */
  protected setRetry(attempt: number, at: number | undefined) {
    this.attempts = attempt;
    this.retryAt = at;
  }

  protected setState(s: LinkState) {
    if (s === this.current) return;
    const was = this.current;
    this.current = s;
    if (was === "connected") this.local?.disconnected();
    if (s === "idle") this.local?.stop();
    this.states.emit(s);
    if (s === "connected" && this.current === "connected") this.local?.connected();
  }
  /** An event from Core; with the TS resume steps a duplicate session.event is dropped here. */
  protected emitEvent(e: CoreEvent) {
    const out = this.local ? this.local.incoming(e) : e;
    if (out) this.eventFns.emit(out);
  }
  protected diagnose(d: Diagnostic) {
    this.diagFns.emit(d);
  }
  /** A binary message from Core: split and handed on, or counted as a diagnostic. */
  protected emitFrame(data: ArrayBuffer | Uint8Array) {
    const r = splitFrame(data);
    if (r.ok) this.frameFns.emit(r.frame);
    else this.diagnose({ kind: "frame_dropped", reason: r.error });
  }

  onFrame(fn: (f: BinaryFrame) => void) {
    return this.frameFns.add(fn);
  }

  onState(fn: (s: LinkState) => void) {
    return this.states.add(fn);
  }
  onEvent(fn: (e: CoreEvent) => void) {
    return this.eventFns.add(fn);
  }
  onDiagnostic(fn: (d: Diagnostic) => void) {
    return this.diagFns.add(fn);
  }
  setRetryDelays(ms: readonly number[]) {
    this.retryDelays = [...ms];
  }

  watchSessions(ids: readonly string[], seen?: SeqMap): () => void {
    const local = this.needLocal();
    const holder = `watch-${String(++this.watchers)}`;
    local.watch(holder, ids, seen);
    return () => { local.drop(holder); };
  }
  send(msg: OutboxMessage, opts: { secure?: boolean } = {}): Promise<SendOutcome> {
    return this.needLocal().send(msg, opts.secure === true);
  }
  outbox(): readonly OutboxItem[] {
    return this.needLocal().box.items();
  }
  onOutbox(fn: (items: readonly OutboxItem[]) => void): () => void {
    return this.needLocal().box.onChange(fn);
  }
  retrySend(requestId: string): Promise<void> {
    return this.needLocal().retry(requestId);
  }
  discardSend(requestId: string): void {
    this.needLocal().discard(requestId);
  }
  private needLocal(): LocalResume {
    if (!this.local) throw new Error("this link keeps its outbox elsewhere and must override the F06 methods");
    return this.local;
  }

  events(): AsyncIterable<CoreEvent> {
    const add = (fn: (e: CoreEvent) => void) => this.onEvent(fn);
    const diagnose = (d: Diagnostic) => { this.diagnose(d); };
    return {
      [Symbol.asyncIterator](): AsyncIterator<CoreEvent> {
        const queue: CoreEvent[] = [];
        const waiting: ((r: IteratorResult<CoreEvent>) => void)[] = [];
        let done = false;
        const off = add((e) => {
          const w = waiting.shift();
          if (w) { w({ done: false, value: e }); return; }
          queue.push(e);
          if (queue.length > EVENT_QUEUE_MAX) {
            const dropped = queue.shift();
            diagnose({ kind: "dropped", event: dropped?.event ?? "" });
          }
        });
        return {
          next() {
            if (done) return Promise.resolve({ done: true, value: undefined });
            const e = queue.shift();
            return e ? Promise.resolve({ done: false, value: e }) : new Promise((r) => waiting.push(r));
          },
          return() {
            done = true;
            queue.length = 0;
            off();
            for (const w of waiting.splice(0)) w({ done: true, value: undefined });
            return Promise.resolve({ done: true, value: undefined });
          },
        };
      },
    };
  }

  async call<M extends MethodName>(method: M, params: ParamsOf<M>, opts: CallOpts = {}): Promise<ResultOf<M>> {
    const def = methodDef(method);
    if (def && STRICT) def.params.parse(params);
    const raw = await this.callRaw(method, params as Params, opts);
    if (!def) return raw as ResultOf<M>;
    const parsed = def.result.safeParse(raw);
    if (parsed.success) return parsed.data as ResultOf<M>;
    const message = `${method} returned an unexpected shape: ${parsed.error.message}`;
    if (STRICT) throw new ShapeError(message);
    this.diagnose({ kind: "shape", method, message });
    return raw as ResultOf<M>;
  }

  async callRaw(method: string, params: Params = {}, opts: CallOpts = {}): Promise<unknown> {
    const meta = methodMeta(method);
    if (opts.requestId !== undefined && opts.requestId.length > REQUEST_ID_MAX) {
      throw new CoreError("bad_request", `request_id is longer than ${String(REQUEST_ID_MAX)} characters`);
    }
    // A secure call is never queued or held for later (ARCHITECTURE 4.4).
    if (opts.secure && this.current !== "connected") throw offlineSecure(this.role);
    const gate = this.role === "admin" ? null : this.gate;
    if (gate) {
      // Never ask for a fingerprint for a call that cannot be sent.
      if (this.current !== "connected") throw new OfflineError();
      await gate.check(method, opts.reason ?? method);
    }
    const requestId = opts.requestId ?? (meta?.mutating ? newRequestId() : undefined);
    const sent = requestId === undefined ? params : { ...params, request_id: requestId };
    const timeout = opts.timeoutMs !== undefined ? opts.timeoutMs : meta?.timeoutMs !== undefined ? meta.timeoutMs : timeoutFor(method);
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.once(method, sent, timeout);
      } catch (e) {
        const delay = this.retryDelays[attempt];
        const retry = e instanceof CoreError && e.code === "in_progress" && requestId !== undefined && delay !== undefined;
        if (!retry) throw e;
        await sleep(delay);
      }
    }
  }

  private once(method: string, params: Params, timeout: number | null): Promise<unknown> {
    if (this.current !== "connected") return Promise.reject(new OfflineError());
    return new Promise((resolve, reject) => {
      let timedOut = false;
      const abort = new AbortController();
      const timer =
        timeout === null
          ? undefined
          : setTimeout(() => {
              timedOut = true;
              abort.abort();
              reject(new TimeoutError(method, timeout));
            }, timeout);
      this.transmit(method, params, abort.signal).then(
        (r) => {
          if (timedOut) { this.diagnose({ kind: "late", method }); return; }
          clearTimeout(timer);
          resolve(r);
        },
        (e: unknown) => {
          if (timedOut) return;
          clearTimeout(timer);
          reject(asCoreError(e, { role: this.role }));
        },
      );
    });
  }
}
