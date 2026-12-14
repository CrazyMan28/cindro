/**
 * A scriptable Core for tests and the gallery (ARCHITECTURE 3). FakeCore answers methods and
 * emits events; FakeLink talks to it in-process. tests/contract/fakeDaemon and fakeTauri put the
 * same FakeCore behind a real WebSocket and a fake Tauri IPC, so one script drives all links.
 */
import { controlBackoff } from "../backoff";
import { CoreError, OfflineError, toCoreError } from "../contractA/errors";
import { BaseLink, type CoreEvent, type LinkOpts, type Params } from "./CoreLink";

export type Reply = { ok: true; result: unknown } | { ok: false; error: { code: string; message: string } };
type Answer = unknown;
type Handler = (params: Params) => Answer;

const DEFERRED = Symbol("deferred");
interface Deferred {
  [DEFERRED]: true;
}

const isDeferred = (v: unknown): v is Deferred => typeof v === "object" && v !== null && DEFERRED in v;

function isErrorAnswer(v: unknown): v is { error: { code: string; message: string } } {
  if (!v || typeof v !== "object") return false;
  const keys = Object.keys(v);
  const err = (v as { error?: unknown }).error;
  return keys.length === 1 && !!err && typeof err === "object" && typeof (err as { code?: unknown }).code === "string";
}

const toReply = (a: Answer): Reply =>
  isErrorAnswer(a) ? { ok: false, error: { code: a.error.code, message: a.error.message } } : { ok: true, result: a };

export class FakeCore {
  private readonly handlers = new Map<string, Handler>();
  private readonly calls = new Map<string, Params[]>();
  private readonly parked = new Map<string, ((r: Reply) => void)[]>();
  private readonly eventFns = new Set<(e: CoreEvent) => void>();
  private readonly dropFns = new Set<() => void>();
  private readonly frameFns = new Set<(bytes: Uint8Array) => void>();
  private refused = false;

  /** While on, every link is refused as if its key were wrong (close 1008 "unauthorized"). */
  refuseKeys(on = true) {
    this.refused = on;
  }
  get refusing(): boolean {
    return this.refused;
  }

  /** Scripts a method. Return a result, `{error: {code, message}}`, or `core.defer()`. */
  handle(method: string, fn: Handler) {
    this.handlers.set(method, fn);
  }
  /** Returned from a handler: the call waits until `settle(method, …)`. */
  defer(): Deferred {
    return { [DEFERRED]: true };
  }
  /** Answers the oldest deferred call of `method`. */
  settle(method: string, answer: Answer) {
    this.parked.get(method)?.shift()?.(toReply(answer));
  }
  /** The params of every call of `method`, in order. */
  seen(method: string): Params[] {
    return this.calls.get(method) ?? [];
  }
  emit(event: string, data: unknown) {
    for (const fn of [...this.eventFns]) fn({ event, data });
  }
  /** Sends one binary message (F12) to every connected link. */
  pushFrame(bytes: Uint8Array) {
    for (const fn of [...this.frameFns]) fn(bytes);
  }
  onFrameBytes(fn: (bytes: Uint8Array) => void) {
    this.frameFns.add(fn);
    return () => void this.frameFns.delete(fn);
  }
  /** Cuts every connection, as if Core restarted. */
  drop() {
    for (const fn of [...this.dropFns]) fn();
  }

  dispatch(method: string, params: Params): Promise<Reply> {
    this.calls.set(method, [...this.seen(method), params]);
    const h = this.handlers.get(method);
    if (!h) return Promise.resolve({ ok: false, error: { code: "unknown_method", message: method } });
    const a = h(params);
    if (!isDeferred(a)) return Promise.resolve(toReply(a));
    return new Promise((r) => this.parked.set(method, [...(this.parked.get(method) ?? []), r]));
  }
  subscribe(fn: (e: CoreEvent) => void) {
    this.eventFns.add(fn);
    return () => void this.eventFns.delete(fn);
  }
  onDrop(fn: () => void) {
    this.dropFns.add(fn);
    return () => void this.dropFns.delete(fn);
  }
}

export class FakeLink extends BaseLink {
  private offs: (() => void)[] = [];
  private readonly pending = new Set<(e: Error) => void>();
  private retryTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly core: FakeCore,
    opts: LinkOpts = {},
  ) {
    super(opts);
  }

  connect(): Promise<void> {
    if (this.state === "connected") return Promise.resolve();
    this.cancelRetry();
    if (this.core.refusing) {
      this.setState("no_token");
      return Promise.reject(new CoreError("no_token", "Cindro Core refused the key"));
    }
    this.offs = [
      this.core.subscribe((e) => { this.emitEvent(e); }),
      this.core.onFrameBytes((b) => { this.emitFrame(b); }),
      this.core.onDrop(() => {
        this.detach();
        const ms = controlBackoff(0, Math.random);
        this.setRetry(1, Date.now() + ms);
        this.retryTimer = setTimeout(() => { this.connect().catch(() => undefined); }, ms);
        this.setState("offline");
      }),
    ];
    this.setRetry(0, undefined);
    this.setState("connected");
    return Promise.resolve();
  }

  retryNow(): Promise<void> {
    return this.connect();
  }

  close() {
    this.cancelRetry();
    this.setRetry(0, undefined);
    this.detach();
    this.setState("idle");
  }

  private cancelRetry() {
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
  }

  private detach() {
    for (const off of this.offs.splice(0)) off();
    for (const fail of [...this.pending]) fail(new OfflineError());
    this.pending.clear();
  }

  protected transmit(method: string, params: Params): Promise<unknown> {
    return new Promise((resolve, reject) => {
      this.pending.add(reject);
      void this.core.dispatch(method, params).then((r) => {
        if (!this.pending.delete(reject)) return;
        if (r.ok) resolve(r.result);
        else reject(toCoreError(r.error));
      });
    });
  }
}
