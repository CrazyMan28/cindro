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
import "../../src/protocol/contractA/methods";
import { verifyLauncherGrant } from "../../src/protocol/contractC/launcherGrant";
import { CoreError, errorCopy } from "../../src/protocol/contractA/errors";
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
    const info = { name: `contract ${role}`, kind: role === "phone" ? "phone" : "laptop", platform: "linux", machineId: `m-${role}` };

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
    // A normal reconnect is granted launcher previews, for both roles (DeviceServer issues it
    // whenever allowsLauncherPreview holds).
    expect(typeof ack.launcher_preview_sig).toBe("string");
    const grant = { serverPk: pin.serverPk, fp: pin.fp, clientNonce: b64(nonce), challenge: ch.challenge as string, deviceId, sig: ack.launcher_preview_sig as string };
    await expect(verifyLauncherGrant(grant)).resolves.toBe(true);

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

/** Pairs a fresh device of `role` over a raw socket and returns its signer, pin and id. */
async function pairFresh(role: "client" | "phone") {
  const { admin } = live();
  const signer = await signerFromSeed(random32());
  const started = (await admin.callRaw("devices.pair_start", { role })) as { code: string; payload: string };
  const qr = parsePairPayload(started.payload);
  const info = { name: `wslink ${role}`, kind: role === "phone" ? "phone" : "laptop", platform: "linux", machineId: `w-${role}-${String(Math.random())}` };
  const p = await socket();
  p.send(pairHello(signer, { ...info, pairCode: started.code }));
  const accepted = await acceptPairAck(await p.next(), { expectedFp: qr?.fp ?? null, role });
  p.close();
  await p.closed;
  if (!accepted.ok) throw new Error(`pairing refused: ${accepted.reason}`);
  return { signer, pin: accepted.pin, info, deviceId: accepted.deviceId };
}

const deviceUrl = () => `ws://127.0.0.1:${String(live().d.devicePort)}/device/ws`;

describe("WsLink device mode against a live jarvisd", () => {
  it("a client: signed handshake, role and map, Contract A, host-only copy, grant, then blocked on revoke", async () => {
    const { admin } = live();
    const { signer, pin, info, deviceId } = await pairFresh("client");
    const link = new WsLink({ url: deviceUrl(), device: { signer, pin, info, role: "client" } });
    try {
      await link.connect();
      expect(link.state).toBe("connected");
      expect(link.role).toBe("client");
      expect(link.capabilities?.get("device.heartbeat")).toBeDefined();
      await expect(link.callRaw("ping")).resolves.toBeDefined();
      // Heartbeat caps go as an object, and Core keeps them (devices.list).
      const caps = { claude_version: "2.1.0", claude_models: ["sonnet"], claude_auth: { ok: true, account_fingerprint: "ab12", detail: "" } };
      await link.callRaw("device.heartbeat", { caps });
      const listed = (await admin.callRaw("devices.list", {})) as { devices: { id: string; caps: unknown }[] };
      expect(listed.devices.find((x) => x.id === deviceId)?.caps).toEqual(caps);
      // A host-only method: Core says forbidden, and the words fit a remote device.
      const err = (await link.callRaw("auth.approve", { challenge_id: "none" }).catch((e: unknown) => e)) as CoreError;
      expect(err.code).toBe("forbidden");
      expect(err.copy).toEqual(errorCopy("forbidden", { role: "client" }));
      await expect.poll(() => link.launcherGrant.valid).toBe(true);
      // It heartbeats on its own: with a 1 s heartbeat Core would close a silent socket in ~3 s.
      await new Promise((r) => setTimeout(r, 4000));
      expect(link.state).toBe("connected");
      await admin.callRaw("devices.revoke", { id: deviceId });
      await expect.poll(() => link.state, { timeout: 10_000 }).toBe("blocked");
      expect(link.blockedReason).toBe("revoked");
      expect(link.launcherGrant.valid).toBe(false);
    } finally {
      link.close();
    }
  }, 30_000);

  it("a phone: a biometric call it does not confirm is never sent", async () => {
    const { signer, pin, info } = await pairFresh("phone");
    const reasons: string[] = [];
    const link = new WsLink({
      url: deviceUrl(),
      device: { signer, pin, info, role: "phone", confirm: (r) => { reasons.push(r); return Promise.resolve(false); } },
    });
    try {
      await link.connect();
      expect(link.role).toBe("phone");
      const biometric = [...(link.capabilities ?? new Map<string, string>()).entries()].find(([, t]) => t === "biometric")?.[0];
      expect(biometric).toBeDefined();
      const err = (await link.callRaw(biometric ?? "", {}, { reason: "Confirm it" }).catch((e: unknown) => e)) as CoreError;
      expect(err.code).toBe("not_confirmed");
      expect(reasons).toEqual(["Confirm it"]);
    } finally {
      link.close();
    }
  }, 30_000);
});

describe("Team (S03) from a paired phone", () => {
  it("reads bots.list and agents.running, and a pin saved from the phone reaches the desktop", async () => {
    const { admin } = live();
    const { signer, pin, info } = await pairFresh("phone");
    const link = new WsLink({ url: deviceUrl(), device: { signer, pin, info, role: "phone", confirm: () => Promise.resolve(false) } });
    try {
      await link.connect();
      const bots = await link.call("bots.list", {});
      expect(bots.bots.some((b) => b.id === "exec")).toBe(true);
      const running = await link.call("agents.running", {});
      expect(Array.isArray(running.agents)).toBe(true);
      const heard = new Promise<unknown>((ok) => {
        const off = admin.onEvent((e) => {
          if (e.event === "ui.prefs.changed") {
            off();
            ok(e.data);
          }
        });
      });
      const saved = await link.call("ui.prefs.set", { pins: ["exec"] });
      expect(saved.pins).toEqual(["exec"]);
      await expect(heard).resolves.toMatchObject({ pins: ["exec"] });
    } finally {
      link.close();
    }
  }, 30_000);
});

describe("Contract C edges against a live jarvisd", () => {
  it("signing the wrong bytes gets a terminal bad_signature that wipes previews", async () => {
    const { signer, info } = await pairFresh("client");
    const s = await socket();
    s.send(reconnectHello(signer, { ...info, clientNonce: random32() }));
    const ch = await s.next();
    expect(typeof ch.challenge).toBe("string");
    s.send({ sig: b64(await signer.sign(new TextEncoder().encode("not the challenge"))) });
    expect(await s.next()).toMatchObject({ id: 0, ok: false, error: { code: "bad_signature" } });
    expect(classifyHandshakeError("bad_signature")).toEqual({ terminal: true, wipePreviews: true });
    const end = await s.closed;
    expect(end.reason).toBe("bad signature");
    expect(classifyClose(end.reason)).toEqual({ terminal: true, wipePreviews: true });
  }, 30_000);

  it("a kill switch wipes previews but is not terminal: the device reconnects, without a grant until cleared", async () => {
    const { admin } = live();
    const { signer, pin, info, deviceId } = await pairFresh("client");
    const link = new WsLink({ url: deviceUrl(), device: { signer, pin, info, role: "client" }, random: () => 0 });
    try {
      await link.connect();
      await expect.poll(() => link.launcherGrant.valid).toBe(true);
      await admin.callRaw("killswitch.set", { scope: "device", id: deviceId, reason: "contract test" });
      await expect.poll(() => link.launcherGrant.valid, { timeout: 10_000 }).toBe(false);
      expect(classifyClose("device stopped by a kill switch")).toEqual({ terminal: false, wipePreviews: true });
      // Not terminal: it comes back by itself (still stopped, so no grant).
      await expect.poll(() => link.state, { timeout: 10_000 }).toBe("connected");
      expect(link.launcherGrant.valid).toBe(false);
      await admin.callRaw("killswitch.clear", { scope: "device", id: deviceId });
      link.close();
      await link.connect();
      await expect.poll(() => link.launcherGrant.valid).toBe(true);
    } finally {
      link.close();
    }
  }, 30_000);
});
