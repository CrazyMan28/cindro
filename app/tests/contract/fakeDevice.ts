/**
 * A FakeCore behind a Contract C device port (DeviceServer's handshake): hello with a client
 * nonce → `{challenge, server_sig, server_pk}` signed with the vectors' server key → `{sig}` →
 * the auth ack with a launcher grant, then Contract A frames to the FakeCore. Lets WsLink's
 * device mode run without a daemon.
 */
import type { AddressInfo } from "node:net";
import { WebSocketServer, type WebSocket } from "ws";
import v from "../vectors/handshake.json";
import { b64, concat, deviceIdFor, signerFromSeed, unb64, type Signer } from "../../src/protocol/contractC/handshake";
import { FakeCore } from "../../src/protocol/link/FakeLink";
import { rawText } from "./text";

const hex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (h) => parseInt(h, 16));
const utf8 = (s: string) => new TextEncoder().encode(s);

/** What the fake does with the next connections. */
export type DevicePlan =
  | { kind: "serve" }
  /** An id-0 error and a 1008 close with `reason` (e.g. not_paired / "not paired"). */
  | { kind: "refuse"; code: string; reason: string }
  /** A server proof that is not a signature by the presented key. */
  | { kind: "forge" };

export interface FakeDevice {
  url: string;
  core: FakeCore;
  /** Client nonces seen, one per hello. */
  nonces: string[];
  connections(): number;
  plan(p: DevicePlan): void;
  /** Closes every authed socket with 1008 and `reason`, as DeviceServer does. */
  closeAll(reason: string): void;
  close(): Promise<void>;
}

export const DEVICE_CAPS = { "session.list": "read", "device.heartbeat": "read", "jobs.cancel": "action", "auth.approve": "biometric" };

export async function startFakeDevice(opts: { events?: boolean } = {}): Promise<FakeDevice> {
  const server: Signer = await signerFromSeed(hex(v.server.seed_hex));
  const core = new FakeCore();
  const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await new Promise<void>((r) => wss.once("listening", () => { r(); }));
  const authed = new Set<WebSocket>();
  const nonces: string[] = [];
  let plan: DevicePlan = { kind: "serve" };
  let accepted = 0;
  const send = (ws: WebSocket, frame: unknown) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(frame));
  };
  core.subscribe((e) => {
    for (const ws of authed) send(ws, { v: 1, event: e.event, data: e.data });
  });

  wss.on("connection", (ws) => {
    accepted++;
    const p = plan;
    let nonce: Uint8Array | undefined;
    let challenge: Uint8Array | undefined;
    let deviceId = "";
    ws.on("close", () => authed.delete(ws));
    ws.on("message", (raw) => {
      void (async () => {
        const f = JSON.parse(rawText(raw)) as Record<string, unknown>;
        if (authed.has(ws)) {
          const id = f.id as number;
          const r = await core.dispatch(f.method as string, (f.params ?? {}) as Record<string, unknown>);
          send(ws, r.ok ? { v: 1, id, ok: true, result: r.result } : { v: 1, id, ok: false, error: r.error });
          return;
        }
        if (f.hello === true) {
          nonces.push(String(f.client_nonce));
          if (p.kind === "refuse") {
            send(ws, { v: 1, id: 0, ok: false, error: { code: p.code, message: p.code } });
            ws.close(1008, p.reason);
            return;
          }
          nonce = unb64(String(f.client_nonce));
          challenge = crypto.getRandomValues(new Uint8Array(32));
          deviceId = await deviceIdFor(unb64(String(f.device_pubkey)));
          const sig = p.kind === "forge" ? crypto.getRandomValues(new Uint8Array(64)) : await server.sign(concat(utf8("cindro-server-auth-v1"), nonce, challenge));
          if (opts.events) send(ws, { v: 1, event: "devices.changed", data: {} });
          send(ws, { challenge: b64(challenge), server_sig: b64(sig), server_pk: v.server.server_pk_b64 });
          return;
        }
        if (typeof f.sig === "string" && nonce && challenge) {
          const grant = await server.sign(concat(utf8("cindro-launcher-preview-v1"), nonce, challenge, utf8(deviceId)));
          if (opts.events) send(ws, { v: 1, event: "devices.changed", data: {} });
          authed.add(ws);
          send(ws, { ok: true, authed: true, device_id: deviceId, fp: v.server.fp, capabilities: DEVICE_CAPS, heartbeat_ms: 1000, launcher_preview_sig: b64(grant) });
        }
      })();
    });
  });

  const { port } = wss.address() as AddressInfo;
  return {
    url: `ws://127.0.0.1:${String(port)}/device/ws`,
    core,
    nonces,
    connections: () => accepted,
    plan: (next) => {
      plan = next;
    },
    closeAll: (reason) => {
      for (const ws of authed) ws.close(1008, reason);
      authed.clear();
    },
    close: () =>
      new Promise<void>((r) => {
        for (const ws of wss.clients) ws.terminate();
        wss.close(() => { r(); });
      }),
  };
}
