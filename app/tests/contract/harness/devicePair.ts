/**
 * Pairs a test device with a live jarvisd the way a real one does (Contract C hello on the
 * device port with a fresh Ed25519 key and the six-digit code), then hangs up. The device stays
 * paired (offline) until it is revoked. Used by P04's live spec; device.contract.test.ts keeps
 * its own socket because it also reconnects.
 */
import WebSocket from "ws";
import { acceptPairAck, pairHello, parsePairPayload, signerFromSeed, type DeviceInfo, type Pin, type Signer } from "../../../src/protocol/contractC/handshake";
import type { WsLink } from "../../../src/protocol/link/WsLink";

export interface PairedDevice {
  deviceId: string;
  name: string;
}

/** A paired device as WsLink's device mode takes it. */
export interface DeviceLinkIdentity {
  signer: Signer;
  pin: Pin;
  info: DeviceInfo;
  deviceId: string;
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

/**
 * Pairs a fresh device (minting the code over the admin link) and hands back what a WsLink in
 * device mode needs to reconnect as it (L01's phone cases). Like device.contract.test.ts's own.
 */
export async function pairForLink(admin: WsLink, devicePort: number, role: "phone" | "client"): Promise<DeviceLinkIdentity> {
  const signer = await signerFromSeed(crypto.getRandomValues(new Uint8Array(32)));
  const started = (await admin.callRaw("devices.pair_start", { role })) as { code: string; payload: string };
  const info: DeviceInfo = { name: `stage ${role}`, kind: role === "phone" ? "phone" : "laptop", platform: "linux", machineId: `stage-${role}-${String(Math.random())}` };
  const ws = new WebSocket(`ws://127.0.0.1:${String(devicePort)}/device/ws`);
  await new Promise((ok, fail) => {
    ws.once("open", ok);
    ws.once("error", fail);
  });
  const ack = new Promise<Record<string, unknown>>((ok) => {
    ws.once("message", (m: Buffer) => { ok(JSON.parse(m.toString("utf8")) as Record<string, unknown>); });
  });
  ws.send(JSON.stringify(pairHello(signer, { ...info, pairCode: started.code })));
  const accepted = await acceptPairAck(await ack, { expectedFp: parsePairPayload(started.payload)?.fp ?? null, role });
  ws.close();
  if (!accepted.ok) throw new Error(`pairing refused: ${accepted.reason}`);
  return { signer, pin: accepted.pin, info, deviceId: accepted.deviceId };
}
