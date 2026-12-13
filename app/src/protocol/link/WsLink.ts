/**
 * Contract A over a browser WebSocket (ARCHITECTURE 4.2): dev, the gallery and the web build.
 * Desktop and Android use TauriLink instead, so the admin token never enters a webview there.
 */
import { controlBackoff } from "../backoff";
import { CoreError, OfflineError } from "../contractA/errors";
import { encodeRequest, parseFrame } from "../contractA/frames";
import { redact } from "../redact";
import { BaseLink, type Params } from "./CoreLink";

/** Core closes a socket with a bad token using 1008 "unauthorized" (ControlServer::onNewConnection). */
const POLICY_VIOLATION = 1008;
const ABNORMAL = 1006;
/** How long Core may take to answer the first ping before the attempt counts as failed. */
const HANDSHAKE_MS = 10_000;
/** How often the handshake checks whether Core already closed the socket. */
const POLL_MS = 50;
/** How long a CLOSING socket may take to fire `close` before the handshake calls it refused. */
const CLOSE_GRACE_MS = 300;
/** Timed-out calls remembered so a late reply still reaches the diagnostics. */
const LATE_MAX = 256;

export interface WsLinkOpts {
  /** `ws://127.0.0.1:<port>/control/ws`; the token is added as `?token=`. */
  url: string;
  token: string;
  random?: () => number;
  /** Runs `fn` after `ms`; returns a cancel. Tests capture the delays here. */
  schedule?: (fn: () => void, ms: number) => () => void;
}

interface Pending {
  resolve(v: unknown): void;
  reject(e: unknown): void;
}

/** One socket and how it ends. */
interface Socket {
  ws: WebSocket;
  /** The socket is gone: `code` 1008 means the key was refused. */
  end(code: number): void;
  /** Stops the handshake timers. */
  stop(): void;
}

const defaultSchedule = (fn: () => void, ms: number) => {
  const t = setTimeout(fn, ms);
  return () => { clearTimeout(t); };
};

const byteLength = (s: string) => new TextEncoder().encode(s).length;

export class WsLink extends BaseLink {
  private sock: Socket | undefined;
  private opening: Promise<void> | undefined;
  /** Rejects the in-flight connect(); close() uses it so connect() never hangs. */
  private failOpening: ((e: CoreError) => void) | undefined;
  private backoffIndex = 0;
  private cancelRetry: (() => void) | undefined;
  /** Bumped by close(): anything scheduled before it is a no-op. */
  private generation = 0;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly late = new Map<number, string>();
  private readonly random: () => number;
  private readonly schedule: (fn: () => void, ms: number) => () => void;

  constructor(private readonly opts: WsLinkOpts) {
    super();
    this.random = opts.random ?? Math.random;
    this.schedule = opts.schedule ?? defaultSchedule;
  }

  connect(): Promise<void> {
    if (this.state === "connected") return Promise.resolve();
    this.clearRetry();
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

  retryNow(): Promise<void> {
    this.clearRetry();
    this.backoffIndex = 0;
    return this.connect();
  }

  close() {
    this.generation++;
    this.clearRetry();
    this.backoffIndex = 0;
    this.setRetry(0, undefined);
    const sock = this.sock;
    this.sock = undefined;
    sock?.stop();
    sock?.ws.close();
    this.failPending();
    const fail = this.failOpening;
    this.failOpening = undefined;
    this.opening = undefined;
    fail?.(new OfflineError());
    this.setState("idle");
  }

  protected transmit(method: string, params: Params, signal: AbortSignal): Promise<unknown> {
    const sock = this.sock;
    if (!sock) return Promise.reject(new OfflineError());
    if (sock.ws.readyState !== WebSocket.OPEN) {
      // Core closed it but the runtime has not fired `close` yet (it may never: an older Core
      // keeps TCP open after its close frame). Treat it as the drop it is.
      sock.end(ABNORMAL);
      return Promise.reject(new OfflineError());
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      signal.addEventListener(
        "abort",
        () => {
          if (!this.pending.delete(id)) return;
          this.rememberLate(id, method);
          reject(new OfflineError());
        },
        { once: true },
      );
      sock.ws.send(encodeRequest(id, method, params));
    });
  }

  private open(): Promise<void> {
    const gen = this.generation;
    this.setState("connecting");
    const url = `${this.opts.url}?token=${encodeURIComponent(this.opts.token)}`;
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const settle = (e?: CoreError) => {
        if (settled) return;
        settled = true;
        if (this.failOpening === fail) this.failOpening = undefined;
        if (e) reject(e);
        else resolve();
      };
      const fail = (e: CoreError) => { settle(e); };
      this.failOpening = fail;

      const ws = new WebSocket(url);
      let opened = false;
      let ready = false;
      let poll: ReturnType<typeof setInterval> | undefined;
      let handshake: ReturnType<typeof setTimeout> | undefined;
      let grace: ReturnType<typeof setTimeout> | undefined;
      const stopTimers = () => {
        clearInterval(poll);
        clearTimeout(handshake);
        clearTimeout(grace);
      };

      const end = (code: number) => {
        if (this.sock !== sock) return;
        stopTimers();
        this.sock = undefined;
        this.failPending();
        if (gen !== this.generation) return;
        if (code === POLICY_VIOLATION) {
          this.backoffIndex = 0;
          this.setRetry(0, undefined);
          settle(new CoreError("no_token", "Cindro Core refused the key"));
          this.setState("no_token");
          return;
        }
        settle(new OfflineError());
        this.scheduleReconnect();
        this.setState("offline");
      };
      const sock: Socket = { ws, end, stop: stopTimers };
      this.sock = sock;

      const onReady = () => {
        if (this.sock !== sock || ready) return;
        ready = true;
        stopTimers();
        this.backoffIndex = 0;
        this.setRetry(0, undefined);
        this.setState("connected");
        settle();
      };

      ws.onopen = () => {
        if (this.sock !== sock) return;
        opened = true;
        // Core accepts the upgrade before it checks the key and then refuses with close 1008,
        // so only a reply proves the key: "connected" waits for the first ping's answer.
        const id = this.nextId++;
        this.pending.set(id, {
          resolve: onReady,
          // An error reply is still a reply; failPending's OfflineError is not.
          reject: (e: unknown) => {
            if (!(e instanceof OfflineError)) onReady();
          },
        });
        ws.send(encodeRequest(id, "ping", {}));
        handshake = setTimeout(() => {
          this.pending.delete(id);
          end(ABNORMAL);
          ws.close();
        }, HANDSHAKE_MS);
        poll = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) return;
          clearInterval(poll);
          // Core closed during the handshake. Wait briefly for the close code; an older Core
          // keeps TCP open after its 1008 so `close` never fires, and closing before the
          // first reply only ever means a refused key.
          grace = setTimeout(() => { end(POLICY_VIOLATION); }, CLOSE_GRACE_MS);
        }, POLL_MS);
      };
      ws.onmessage = (m: MessageEvent) => { this.receive(typeof m.data === "string" ? m.data : ""); };
      ws.onclose = (ev: CloseEvent) => { end(ev.code); };
      // Some runtimes (Node's undici) fire only `error` when the connection is refused.
      ws.onerror = () => {
        if (!opened) end(ABNORMAL);
      };
    });
  }

  private clearRetry() {
    this.cancelRetry?.();
    this.cancelRetry = undefined;
    this.setRetry(this.attempt, undefined);
  }

  private scheduleReconnect() {
    this.clearRetry();
    const gen = this.generation;
    const index = this.backoffIndex++;
    const ms = controlBackoff(index, this.random);
    this.cancelRetry = this.schedule(() => {
      this.cancelRetry = undefined;
      if (gen !== this.generation) return;
      this.connect().catch(() => undefined);
    }, ms);
    this.setRetry(index + 1, Date.now() + ms);
  }

  private failPending() {
    const all = [...this.pending.values()];
    this.pending.clear();
    for (const p of all) p.reject(new OfflineError());
  }

  private rememberLate(id: number, method: string) {
    this.late.set(id, method);
    if (this.late.size > LATE_MAX) {
      const oldest = this.late.keys().next();
      if (!oldest.done) this.late.delete(oldest.value);
    }
  }

  /** A frame that is not Contract A, safe to log: redacted when it is JSON, else only its size. */
  private badFrameText(text: string): string {
    try {
      return JSON.stringify(redact(JSON.parse(text) as unknown)).slice(0, 200);
    } catch {
      return `not JSON (${String(byteLength(text))} bytes)`;
    }
  }

  private receive(text: string) {
    const f = parseFrame(text);
    if (f.kind === "bad") { this.diagnose({ kind: "bad_frame", text: this.badFrameText(text) }); return; }
    if (f.kind === "event") { this.emitEvent({ event: f.event, data: f.data }); return; }
    if (f.id === 0 && !f.ok) { this.diagnose({ kind: "bad_request", message: f.error.message }); return; }
    const p = this.pending.get(f.id);
    if (!p) {
      const method = this.late.get(f.id);
      if (method !== undefined) {
        this.late.delete(f.id);
        this.diagnose({ kind: "late", method });
      }
      return;
    }
    this.pending.delete(f.id);
    if (f.ok) p.resolve(f.result);
    else p.reject(f.error);
  }
}
