/**
 * Rust's device link, played in Node for the @live specs (S01): `device_pair` and
 * `device_connect`/`device_call`/`device_close` over a real Contract C socket to jarvisd's device
 * port, with the handshake helpers the app itself uses. States and events go to the page as Rust
 * sends them (`device://state`, `device://event`).
 */
import WebSocket from "ws";
import {
  acceptPairAck,
  challengeResponse,
  pairHello,
  reconnectHello,
  signerFromSeed,
  type Signer,
  verifyServer,
} from "../../src/protocol/contractC/handshake";
import { type Shim, ShimError } from "./tauriShim";

type Frame = Record<string, unknown>;
type Pin = Extract<Awaited<ReturnType<typeof acceptPairAck>>, { ok: true }>["pin"];

const text = (m: WebSocket.RawData) => (Buffer.isBuffer(m) ? m.toString("utf8") : Array.isArray(m) ? Buffer.concat(m).toString("utf8") : Buffer.from(m).toString("utf8"));
const random32 = () => crypto.getRandomValues(new Uint8Array(32));

function open(url: string) {
  const ws = new WebSocket(url);
  const queue: Frame[] = [];
  const waiting: ((f: Frame) => void)[] = [];
  ws.on("message", (m) => {
    const f = JSON.parse(text(m)) as Frame;
    const w = waiting.shift();
    if (w) w(f);
    else queue.push(f);
  });
  const ready = new Promise<void>((ok, fail) => {
    ws.once("open", () => { ok(); });
    ws.once("error", fail);
  });
  return {
    ws,
    ready,
    send: (f: unknown) => { ws.send(JSON.stringify(f)); },
    next: () => {
      const f = queue.shift();
      return f ? Promise.resolve(f) : new Promise<Frame>((r) => waiting.push(r));
    },
    /** Frames that arrive once the handshake is done go here instead of the queue. */
    onFrame: (fn: (f: Frame) => void) => {
      ws.removeAllListeners("message");
      for (const f of queue.splice(0)) fn(f);
      ws.on("message", (m) => { fn(JSON.parse(text(m)) as Frame); });
    },
  };
}

export interface DeviceDriver {
  handle(cmd: string, args: Record<string, unknown>): Promise<unknown> | undefined;
  attach(shim: Shim): void;
  deviceId(): string | undefined;
  close(): void;
}

export function deviceDriver(): DeviceDriver {
  let shim: Shim | undefined;
  let signer: Signer | undefined;
  let pin: Pin | undefined;
  let url: string | undefined;
  let id: string | undefined;
  const info = { name: "Cindro app", kind: "laptop", platform: "linux", machineId: `e2e-${String(Date.now())}` };
  let sock: ReturnType<typeof open> | undefined;
  let beat: ReturnType<typeof setInterval> | undefined;
  let nextId = 1;
  const pending = new Map<number, { ok: (v: unknown) => void; fail: (e: unknown) => void }>();
  const state = (p: unknown) => { void shim?.emit("device://state", p); };

  const stop = () => {
    clearInterval(beat);
    beat = undefined;
    sock?.ws.removeAllListeners("close");
    sock?.ws.close();
    sock = undefined;
    for (const p of pending.values()) p.fail(new ShimError("offline"));
    pending.clear();
  };

  const pair = async (host: string, code: string) => {
    signer = await signerFromSeed(random32());
    url = `ws://${host}/device/ws`;
    const s = open(url);
    try {
      await s.ready;
    } catch {
      throw new ShimError("offline");
    }
    s.send(pairHello(signer, { ...info, pairCode: code }));
    const ack = await s.next();
    s.ws.close();
    if (ack.ok !== true) throw new ShimError(String((ack.error as { code?: string } | undefined)?.code ?? "refused"));
    const accepted = await acceptPairAck(ack, { expectedFp: null, role: "client" });
    if (!accepted.ok) throw new ShimError("fp_mismatch");
    pin = accepted.pin;
    id = accepted.deviceId;
    return { deviceId: id, sameCore: false, fpWarning: false, capabilities: {} };
  };

  const connect = async () => {
    stop();
    if (!url || !signer || !pin) throw new ShimError("not_paired");
    state({ state: "connecting" });
    const s = open(url);
    sock = s;
    await s.ready;
    const nonce = random32();
    s.send(reconnectHello(signer, { ...info, clientNonce: nonce }));
    const ch = await s.next();
    const proof = await verifyServer(ch, pin, nonce);
    if (!proof.ok) {
      state({ state: "blocked", reason: "fp_mismatch" });
      return;
    }
    s.send(await challengeResponse(signer, ch.challenge as string));
    const ack = await s.next();
    if (ack.ok !== true) {
      state({ state: "blocked", reason: String((ack.error as { code?: string } | undefined)?.code ?? "other") });
      return;
    }
    s.onFrame((f) => {
      const p = typeof f.id === "number" ? pending.get(f.id) : undefined;
      if (p && typeof f.id === "number") {
        pending.delete(f.id);
        if (f.ok === true) p.ok(f.result ?? null);
        else p.fail(new ShimError(String((f.error as { code?: string } | undefined)?.code ?? "error")));
        return;
      }
      if (typeof f.event === "string") void shim?.emit("device://event", { event: f.event, data: f.data });
    });
    s.ws.on("close", () => { state({ state: "offline", retryInMs: 1000, attempt: 1 }); });
    const every = typeof ack.heartbeat_ms === "number" ? Math.max(200, ack.heartbeat_ms / 2) : 5000;
    beat = setInterval(() => { s.send({ v: 1, id: nextId++, method: "device.heartbeat", params: {} }); }, every);
    state({ state: "connected" });
  };

  const call = (method: string, params: unknown) => {
    if (!sock) return Promise.reject(new ShimError("offline"));
    const n = nextId++;
    const s = sock;
    return new Promise((ok, fail) => {
      pending.set(n, { ok, fail });
      s.send({ v: 1, id: n, method, params: params ?? {} });
    });
  };

  return {
    handle: (cmd, args) => {
      switch (cmd) {
        case "device_pair":
          return pair(String(args.host), String(args.code));
        case "device_connect":
          // Answers at once, as Rust does; the states follow.
          void connect().catch(() => { state({ state: "offline", retryInMs: 1000, attempt: 1 }); });
          return Promise.resolve(null);
        case "device_call":
          return call(String(args.method), args.params);
        case "device_close":
          stop();
          return Promise.resolve(null);
        case "device_saved":
          return Promise.resolve(url && id ? { host: url.replace(/^ws:\/\//, "").replace(/\/device\/ws$/, ""), deviceId: id } : null);
        default:
          return undefined;
      }
    },
    attach: (s) => { shim = s; },
    deviceId: () => id,
    close: stop,
  };
}

/** One Contract A call on the admin control socket (the harness's key), for @live setup and checks. */
export async function adminCall(url: string, key: string, method: string, params: Record<string, unknown> = {}): Promise<unknown> {
  const u = new URL(url);
  u.searchParams.set("token", key);
  const s = open(u.toString());
  await s.ready;
  try {
    s.send({ v: 1, id: 1, method, params });
    for (;;) {
      const f = await s.next();
      if (f.id !== 1) continue;
      if (f.ok !== true) throw new Error(`${method}: ${JSON.stringify(f.error)}`);
      return f.result;
    }
  } finally {
    s.ws.close();
  }
}
