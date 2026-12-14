/**
 * Contract A over a browser WebSocket (ARCHITECTURE 4.2): dev, the gallery and the web build.
 * Desktop and Android use TauriLink instead, so the admin token never enters a webview there.
 *
 * Device mode (`device` instead of `token`, ARCHITECTURE 4.3) speaks as a paired device on
 * Core's device port: the signed Contract C handshake, then Contract A behind a TierGate, its
 * own heartbeat, the launcher preview grant and Contract C close handling. The apps run the
 * same thing in Rust (DeviceConn); this one serves tests and the browser-hosted dev link.
 */
import { controlBackoff } from "../backoff";
import { CoreError, OfflineError } from "../contractA/errors";
import { encodeRequest, parseFrame } from "../contractA/frames";
import { parseCapabilities, type Capabilities } from "../contractC/capabilities";
import {
  b64,
  challengeResponse,
  classifyClose,
  classifyHandshakeError,
  deviceBackoff,
  deviceIdFor,
  fpMismatchAction,
  reconnectHello,
  verifyPresented,
  verifyServer,
  type DeviceInfo,
  type Pin,
  type Signer,
} from "../contractC/handshake";
import { LauncherGrant } from "../contractC/launcherGrant";
import { TierGate } from "../contractC/tierGate";
import { redact } from "../redact";
import { BaseLink, type LinkRole, type OutboxStore, type Params } from "./CoreLink";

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

interface DeviceBase {
  /** The device's Ed25519 key. */
  signer: Signer;
  /** The server key pinned at pairing. */
  pin: Pin;
  info: DeviceInfo;
}

/** A paired device: a client, or a phone that brings its fingerprint prompt (TierGate). */
export type DeviceLinkOpts =
  | (DeviceBase & { role: "client" })
  | (DeviceBase & { role: "phone"; confirm: (reason: string) => Promise<boolean> });

interface CommonOpts {
  /** `ws://127.0.0.1:<port>/control/ws` (the token is added as `?token=`), or the device port's `/device/ws`. */
  url: string;
  random?: (() => number) | undefined;
  /** Runs `fn` after `ms`; returns a cancel. Tests capture the reconnect delays here. */
  schedule?: ((fn: () => void, ms: number) => () => void) | undefined;
  /** Where the outbox and resume cursor live (F06): browserStore in the web build, memory by default. */
  outbox?: OutboxStore | undefined;
}

export type WsLinkOpts = CommonOpts & ({ token: string; device?: undefined } | { device: DeviceLinkOpts; token?: undefined });

/** Contract C close reasons that block the link, by the reason the app reports (as DeviceConn). */
const BLOCKING_CLOSES: Readonly<Record<string, string>> = {
  "device revoked": "revoked",
  "not paired": "not_paired",
  "bad signature": "bad_signature",
  "the same machine came online as another OS": "same_machine",
  "bad pubkey": "bad_pubkey",
  "bad pair code": "bad_pair_code",
  "provider protocol required": "provider_protocol_required",
};
/** The error a blocked connect() rejects with: a revoked device is simply no longer paired. */
const blockedCode = (reason: string) => (reason === "revoked" ? "not_paired" : reason);

/** Core's heartbeat interval, clamped like the Rust link (1 s to 5 min, 30 s when absent). */
const HEARTBEAT = { minMs: 1000, maxMs: 300_000, defaultMs: 30_000 } as const;
const heartbeatMs = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(HEARTBEAT.maxMs, Math.max(HEARTBEAT.minMs, v)) : HEARTBEAT.defaultMs;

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
  private readonly device: DeviceLinkOpts | undefined;
  private readonly tierGate: TierGate | null;
  private caps: Capabilities | null = null;
  private warned = false;
  private blocked: string | undefined;
  private heartbeat: ReturnType<typeof setTimeout> | undefined;
  /** Launcher previews may show while this holds (device mode; never valid for an admin link). */
  readonly launcherGrant = new LauncherGrant();

  constructor(private readonly opts: WsLinkOpts) {
    super(opts.outbox ? { outbox: opts.outbox } : {});
    this.random = opts.random ?? Math.random;
    this.schedule = opts.schedule ?? defaultSchedule;
    this.device = opts.device;
    // Throws for a phone without its fingerprint prompt: it would let biometric calls through.
    this.tierGate = opts.device ? new TierGate(new Map(), opts.device) : null;
  }

  override get role(): LinkRole {
    return this.device?.role ?? "admin";
  }
  /** The map from the last auth ack (device mode); `null` before it and for an admin link. */
  override get capabilities(): Capabilities | null {
    return this.caps;
  }
  protected override get gate(): TierGate | null {
    return this.tierGate;
  }
  /** A phone connected to a server key other than the pinned one (FEATURES C.reconnect-auth). */
  get fpWarning(): boolean {
    return this.warned;
  }
  /** Why the link is `blocked` (`revoked`, `not_paired`, `fp_mismatch`, `same_machine`…). */
  override get blockedReason(): string | undefined {
    return this.blocked;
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
    this.stopHeartbeat();
    this.launcherGrant.onClose("");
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
    if (this.device) return this.openDevice(this.device);
    const gen = this.generation;
    this.setState("connecting");
    const url = `${this.opts.url}?token=${encodeURIComponent(this.opts.token ?? "")}`;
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
      ws.binaryType = "arraybuffer";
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
      ws.onmessage = (m: MessageEvent) => {
        if (m.data instanceof ArrayBuffer) this.emitFrame(m.data);
        else this.receive(typeof m.data === "string" ? m.data : "");
      };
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
    const ms = this.device ? deviceBackoff(index, this.random) : controlBackoff(index, this.random);
    this.cancelRetry = this.schedule(() => {
      this.cancelRetry = undefined;
      if (gen !== this.generation) return;
      this.connect().catch(() => undefined);
    }, ms);
    this.setRetry(index + 1, Date.now() + ms);
  }

  /**
   * Device mode: the signed handshake (ARCHITECTURE 4.3), then Contract A. A fresh nonce every
   * time; events Core pushes during the handshake are skipped; one deadline for the whole
   * handshake. Closes are classified by reason (Core uses 1008 for all of them).
   */
  private openDevice(device: DeviceLinkOpts): Promise<void> {
    const gen = this.generation;
    this.setState("connecting");
    const role = device.role;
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

      const ws = new WebSocket(this.opts.url);
      ws.binaryType = "arraybuffer";
      const nonce = crypto.getRandomValues(new Uint8Array(32));
      let opened = false;
      let authed = false;
      let challenge: string | undefined;
      let ownId = "";
      let warned = false;
      let handshake: ReturnType<typeof setTimeout> | undefined;
      let steps: Promise<void> = Promise.resolve();
      const stop = () => {
        clearTimeout(handshake);
        this.stopHeartbeat();
      };

      /** Takes the socket out of service; false when it was not the current one (or close() ran). */
      const detach = () => {
        if (this.sock !== sock) return false;
        stop();
        this.sock = undefined;
        this.failPending();
        ws.close();
        return gen === this.generation;
      };
      const block = (reason: string, wipe: boolean) => {
        if (!detach()) return;
        if (wipe) this.launcherGrant.clear();
        this.backoffIndex = 0;
        this.setRetry(0, undefined);
        this.blocked = reason;
        settle(new CoreError(blockedCode(reason), `the device link is blocked: ${reason}`, { role }));
        this.setState("blocked");
      };
      const offline = () => {
        if (!detach()) return;
        settle(new OfflineError());
        this.scheduleReconnect();
        this.setState("offline");
      };
      const end = (_code: number, reason = "") => {
        if (this.sock !== sock) return;
        this.launcherGrant.onClose(reason);
        if (classifyClose(reason).terminal) block(BLOCKING_CLOSES[reason] ?? "other", false);
        else offline();
      };
      const sock: Socket = { ws, end, stop };
      this.sock = sock;

      const step = async (text: string) => {
        if (this.sock !== sock) return;
        let f: Record<string, unknown>;
        try {
          const v = JSON.parse(text) as unknown;
          if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("not an object");
          f = v as Record<string, unknown>;
        } catch {
          this.diagnose({ kind: "bad_frame", text: this.badFrameText(text) });
          offline();
          return;
        }
        if ("event" in f) return;
        if (f.id === 0 && f.ok === false) {
          const err = f.error as { code?: unknown } | undefined;
          const code = typeof err?.code === "string" ? err.code : "unknown";
          const kind = classifyHandshakeError(code);
          if (kind.terminal) block(code, kind.wipePreviews);
          else {
            if (kind.wipePreviews) this.launcherGrant.clear();
            offline();
          }
          return;
        }
        if (challenge === undefined && typeof f.challenge === "string") {
          const proof = await verifyServer(f, device.pin, nonce);
          if (!proof.ok) {
            // A phone keeps going on a changed key with a warning, but only if the server
            // proves it holds the key it presents; a client refuses outright.
            const warn = proof.reason === "fp_mismatch" && fpMismatchAction(role) === "warn";
            if (!warn) { block(proof.reason, true); return; }
            if (!(await verifyPresented(f, nonce))) { block("bad_server_sig", true); return; }
            warned = true;
          }
          ownId = await deviceIdFor(device.signer.publicKey);
          const reply = await challengeResponse(device.signer, f.challenge);
          if (this.sock !== sock) return;
          challenge = f.challenge;
          ws.send(JSON.stringify(reply));
          return;
        }
        if (challenge !== undefined && f.ok === true && f.authed === true) {
          authed = true;
          clearTimeout(handshake);
          this.caps = parseCapabilities(f.capabilities);
          this.tierGate?.update(this.caps);
          this.warned = warned;
          this.blocked = undefined;
          const sig = f.launcher_preview_sig;
          const offer = !warned && typeof sig === "string"
            ? { serverPk: device.pin.serverPk, fp: device.pin.fp, clientNonce: b64(nonce), challenge, deviceId: ownId, sig, ack: f }
            : null;
          void this.launcherGrant.accept(offer);
          this.backoffIndex = 0;
          this.setRetry(0, undefined);
          this.setState("connected");
          settle();
          this.startHeartbeat(sock, f.heartbeat_ms);
          return;
        }
        this.diagnose({ kind: "bad_frame", text: this.badFrameText(text) });
        offline();
      };

      ws.onopen = () => {
        if (this.sock !== sock) return;
        opened = true;
        ws.send(JSON.stringify(reconnectHello(device.signer, { ...device.info, clientNonce: nonce })));
        handshake = setTimeout(offline, HANDSHAKE_MS);
      };
      ws.onmessage = (m: MessageEvent) => {
        if (m.data instanceof ArrayBuffer) {
          if (authed) this.emitFrame(m.data);
          return;
        }
        const text = typeof m.data === "string" ? m.data : "";
        if (authed) { this.receive(text); return; }
        steps = steps.then(() => step(text)).catch(() => { offline(); });
      };
      ws.onclose = (ev: CloseEvent) => {
        // Let a handshake step that is still verifying finish first: an id-0 error comes
        // just before its close and says more than the close does.
        void steps.then(() => { end(ev.code, ev.reason); });
      };
      ws.onerror = () => {
        if (!opened) offline();
      };
    });
  }

  /** Device mode: `device.heartbeat` at once, then every interval Core asks for. */
  private startHeartbeat(sock: Socket, firstMs: unknown) {
    let every = heartbeatMs(firstMs);
    const beat = () => {
      if (this.sock !== sock) return;
      this.callRaw("device.heartbeat", {}, { timeoutMs: every }).then(
        (r) => {
          const next = (r as { next_heartbeat_ms?: unknown } | null)?.next_heartbeat_ms;
          if (next !== undefined) every = heartbeatMs(next);
        },
        () => undefined,
      );
      this.heartbeat = setTimeout(beat, every);
    };
    beat();
  }

  private stopHeartbeat() {
    clearTimeout(this.heartbeat);
    this.heartbeat = undefined;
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
