/**
 * Pairs a test device with a live jarvisd the way a real one does (Contract C hello on the
 * device port with a fresh Ed25519 key and the six-digit code), then hangs up. The device stays
 * paired (offline) until it is revoked. Used by P04's live spec; device.contract.test.ts keeps
 * its own socket because it also reconnects.
 */
import WebSocket from "ws";
import { acceptPairAck, pairHello, signerFromSeed } from "../../../src/protocol/contractC/handshake";

export interface PairedDevice {
  deviceId: string;
  name: string;
}

export async function pairTestDevice(opts: { devicePort: number; code: string; name: string; kind: "phone" | "laptop" | "pc"; role: "phone" | "client" }): Promise<PairedDevice> {
  const seed = crypto.getRandomValues(new Uint8Array(32));
  const signer = await signerFromSeed(seed);
  const ws = new WebSocket(`ws://127.0.0.1:${String(opts.devicePort)}/device/ws`);
  await new Promise((ok, fail) => {
    ws.once("open", ok);
    ws.once("error", fail);
  });
  const ack = new Promise<Record<string, unknown>>((ok) => {
    ws.once("message", (m: Buffer) => { ok(JSON.parse(m.toString("utf8")) as Record<string, unknown>); });
  });
  ws.send(JSON.stringify(pairHello(signer, { name: opts.name, kind: opts.kind, platform: "linux", machineId: `test-${opts.name}`, pairCode: opts.code })));
  const accepted = await acceptPairAck(await ack, { expectedFp: null, role: opts.role });
  ws.close();
  if (!accepted.ok) throw new Error(`pairing refused: ${accepted.reason}`);
  return { deviceId: accepted.deviceId, name: opts.name };
}
