/**
 * F05 live test: Contract C against a real jarvisd (PLAN F05). For both roles: mint a code
 * over control → pair on the device port → reconnect with mutual auth → capabilities →
 * heartbeat → revoke → terminal close. A client calling auth.approve gets forbidden.
 */
import WebSocket from "ws";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  acceptPairAck,
  challengeResponse,
  classifyClose,
  classifyHandshakeError,
  deviceIdFor,
  pairHello,
  parsePairPayload,
  reconnectHello,
  signerFromSeed,
  unb64,
  verifyServer,
} from "../../src/protocol/contractC/handshake";
import { verifyLauncherGrant } from "../../src/protocol/contractC/launcherGrant";
import { WsLink } from "../../src/protocol/link/WsLink";
import { startJarvisd, type Jarvisd } from "./harness/jarvisd";
import { rawText } from "./text";

type Frame = Record<string, unknown>;

let d: Jarvisd | undefined;
let admin: WsLink | undefined;

beforeAll(async () => {
  d = await startJarvisd();
  admin = new WsLink({ url: d.url, token: d.adminToken });
  for (let i = 0; i < 100; i++) {
    try {
      await admin.connect();
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}, 90_000);

afterAll(async () => {
  admin?.close();
  await d?.stop();
});

const live = () => {
  if (!d || !admin) throw new Error("jarvisd did not start (see beforeAll)");
  return { d, admin };
};

/** One device socket with a frame queue and the close it ends with. */
async function socket() {
  const ws = new WebSocket(`ws://127.0.0.1:${String(live().d.devicePort)}/device/ws`);
  const queue: Frame[] = [];
  const waiting: ((f: Frame) => void)[] = [];
  ws.on("message", (m) => {
    const f = JSON.parse(rawText(m)) as Frame;
    const w = waiting.shift();
    if (w) w(f);
    else queue.push(f);
  });
  const closed = new Promise<{ code: number; reason: string }>((r) => {
    ws.on("close", (code, reason) => {
      r({ code, reason: reason.toString("utf8") });
    });
  });
  await new Promise((ok, fail) => {
    ws.once("open", ok);
    ws.once("error", fail);
  });
  return {
    send: (f: unknown) => {
      ws.send(JSON.stringify(f));
    },
    next: () => {
      const f = queue.shift();
      return f ? Promise.resolve(f) : new Promise<Frame>((r) => waiting.push(r));
    },
    close: () => {
      ws.close();
    },
    closed,
  };
}

/** After auth Core also pushes events (e.g. devices.changed): wait for the reply to `id`. */
async function reply(s: Awaited<ReturnType<typeof socket>>, id: number): Promise<Frame> {
  for (;;) {
    const f = await s.next();
    if (f.id === id) return f;
  }
}

const random32 = () => crypto.getRandomValues(new Uint8Array(32));
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");

describe.each(["client", "phone"] as const)("Contract C as a %s, against a live jarvisd", (role) => {
  it("pairs, reconnects with mutual auth, heartbeats, and ends terminally on revoke", async () => {
    const { admin } = live();
    const signer = await signerFromSeed(random32());
    const deviceId = await deviceIdFor(signer.publicKey);
    const started = (await admin.callRaw("devices.pair_start", { role })) as { code: string; payload: string };
    const code = started.code;
    // The QR carries the fp: it is the trust anchor, not the plaintext ack.
    const qr = parsePairPayload(started.payload);
    expect(qr?.code).toBe(code);
    expect(qr?.fp).toMatch(/^[0-9a-f]{16}$/);
    const info = { name: `contract ${role}`, kind: role === "phone" ? "phone" : "desktop", platform: "linux", machineId: `m-${role}` };

    // Pair.
    const p = await socket();
    p.send(pairHello(signer, { ...info, pairCode: code }));
    const paired = await p.next();
    expect(paired).toMatchObject({ ok: true, paired: true, device_id: deviceId });
    const accepted = await acceptPairAck(paired, { expectedFp: qr?.fp ?? null, role });
    if (!accepted.ok) throw new Error(`pairing refused: ${accepted.reason}`);
    expect(accepted.fpWarning).toBe(false);
    const pin = accepted.pin;
    expect(pin.fp).toBe(qr?.fp);
    expect(await deviceIdFor(unb64(pin.serverPk))).toBe(pin.fp);
    expect(Object.keys(paired.capabilities as object).length).toBeGreaterThan(10);
    p.close();
    await p.closed;

    // Reconnect: the server proves itself, then we sign its challenge.
    const s = await socket();
    const nonce = random32();
    s.send(reconnectHello(signer, { ...info, clientNonce: nonce }));
    const ch = await s.next();
    await expect(verifyServer(ch, pin, nonce)).resolves.toEqual({ ok: true });
    s.send(await challengeResponse(signer, ch.challenge as string));
    const ack = await s.next();
    expect(ack).toMatchObject({ ok: true, authed: true, device_id: deviceId, fp: pin.fp, heartbeat_ms: 1000 });
    expect((ack.capabilities as Record<string, string>)["device.heartbeat"]).toBeDefined();
    if (typeof ack.launcher_preview_sig === "string") {
      const grant = { serverPk: pin.serverPk, fp: pin.fp, clientNonce: b64(nonce), challenge: ch.challenge as string, deviceId, sig: ack.launcher_preview_sig };
      await expect(verifyLauncherGrant(grant)).resolves.toBe(true);
    }

    // After auth the envelope is Contract A.
    s.send({ v: 1, id: 1, method: "device.heartbeat", params: {} });
    const hb = await reply(s, 1);
    expect(hb).toMatchObject({ id: 1, ok: true });
    expect((hb.result as { next_heartbeat_ms: number }).next_heartbeat_ms).toBe(1000);
    if (role === "client") {
      s.send({ v: 1, id: 2, method: "auth.approve", params: { challenge_id: "none" } });
      expect(await reply(s, 2)).toMatchObject({ id: 2, ok: false, error: { code: "forbidden" } });
    }

    // Revoke: the socket closes with a terminal reason that wipes launcher previews.
    await admin.callRaw("devices.revoke", { id: deviceId });
    const end = await s.closed;
    expect(end.reason).toBe("device revoked");
    expect(classifyClose(end.reason)).toEqual({ terminal: true, wipePreviews: true });

    // And the key no longer gets in.
    const again = await socket();
    again.send(reconnectHello(signer, { ...info, clientNonce: random32() }));
    const refused = await again.next();
    expect(refused).toMatchObject({ id: 0, ok: false, error: { code: "not_paired" } });
    expect(classifyHandshakeError("not_paired")).toEqual({ terminal: true, wipePreviews: true });
    await again.closed;
  }, 30_000);
});
