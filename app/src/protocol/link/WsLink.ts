/**
 * Contract A over a browser WebSocket (ARCHITECTURE 4.2): dev, the gallery and the web build.
 * Desktop and Android use TauriLink instead, so the admin token never enters a webview there.
 */
import { controlBackoff } from "../backoff";
import { OfflineError } from "../contractA/errors";
import { encodeRequest, parseFrame } from "../contractA/frames";
import { redact } from "../redact";
import { BaseLink, type Params } from "./CoreLink";

/** Core closes a socket with a bad token using 1008 "unauthorized" (ControlServer::onNewConnection). */
const POLICY_VIOLATION = 1008;
const ABNORMAL = 1006;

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

const defaultSchedule = (fn: () => void, ms: number) => {
  const t = setTimeout(fn, ms);
  return () => { clearTimeout(t); };
};

export class WsLink extends BaseLink {
  private ws: WebSocket | undefined;
  private opening: Promise<void> | undefined;
  private attempt = 0;
  private cancelRetry: (() => void) | undefined;
  private closedByUs = false;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly random: () => number;
  private readonly schedule: (fn: () => void, ms: number) => () => void;

  constructor(private readonly opts: WsLinkOpts) {
    super();
    this.random = opts.random ?? Math.random;
    this.schedule = opts.schedule ?? defaultSchedule;
  }

  connect(): Promise<void> {
    if (this.state === "connected") return Promise.resolve();
    this.opening ??= this.open().finally(() => (this.opening = undefined));
    return this.opening;
  }

  /** The user pressed Retry: try now and start the backoff over. */
  retryNow(): Promise<void> {
    this.cancelRetry?.();
    this.cancelRetry = undefined;
    this.attempt = 0;
    return this.connect();
  }

  close() {
    this.closedByUs = true;
    this.cancelRetry?.();
    this.cancelRetry = undefined;
    const ws = this.ws;
    this.ws = undefined;
    ws?.close();
    this.failPending();
    this.setState("idle");
  }

  protected transmit(method: string, params: Params): Promise<unknown> {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return Promise.reject(new OfflineError());
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      ws.send(encodeRequest(id, method, params));
    });
  }

  private open(): Promise<void> {
    this.closedByUs = false;
    this.setState("connecting");
    const url = `${this.opts.url}?token=${encodeURIComponent(this.opts.token)}`;
    return new Promise<void>((resolve, reject) => {
      let opened = false;
      const ws = new WebSocket(url);
      this.ws = ws;
      ws.onopen = () => {
        opened = true;
        this.attempt = 0;
        this.setState("connected");
        resolve();
      };
      ws.onmessage = (m: MessageEvent) => { this.receive(typeof m.data === "string" ? m.data : ""); };
      const ended = (code: number) => {
        if (this.ws !== ws) return;
        this.ws = undefined;
        this.failPending();
        if (!opened) reject(code === POLICY_VIOLATION ? new Error("refused") : new OfflineError());
        if (this.closedByUs) return;
        if (code === POLICY_VIOLATION) { this.setState("no_token"); return; }
        this.setState("offline");
        this.scheduleReconnect();
      };
      ws.onclose = (ev: CloseEvent) => { ended(ev.code); };
      // Some runtimes (Node's undici) fire only `error` when the connection is refused.
      ws.onerror = () => {
        if (!opened) ended(ABNORMAL);
      };
    });
  }

  private scheduleReconnect() {
    const ms = controlBackoff(this.attempt++, this.random);
    this.cancelRetry = this.schedule(() => {
      this.cancelRetry = undefined;
      this.connect().catch(() => undefined);
    }, ms);
  }

  private failPending() {
    const all = [...this.pending.values()];
    this.pending.clear();
    for (const p of all) p.reject(new OfflineError());
  }

  private receive(text: string) {
    const f = parseFrame(text);
    if (f.kind === "bad") { this.diagnose({ kind: "bad_frame", text: redact(text.slice(0, 200)) }); return; }
    if (f.kind === "event") { this.emitEvent({ event: f.event, data: f.data }); return; }
    if (f.id === 0 && !f.ok) { this.diagnose({ kind: "bad_request", message: f.error.message }); return; }
    const p = this.pending.get(f.id);
    if (!p) return;
    this.pending.delete(f.id);
    if (f.ok) p.resolve(f.result);
    else p.reject(f.error);
  }
}
