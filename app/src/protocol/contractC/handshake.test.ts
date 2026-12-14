import { describe, expect, it, vi } from "vitest";
import v from "../../../tests/vectors/handshake.json";
import {
  acceptPairAck,
  b64,
  challengeResponse,
  classifyClose,
  classifyHandshakeError,
  deviceBackoff,
  deviceIdFor,
  fpMismatchAction,
  pairHello,
  parsePairPayload,
  reconnectHello,
  signerFromSeed,
  unb64,
  verifyPresented,
  verifyServer,
} from "./handshake";

const hex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (h) => parseInt(h, 16));
const pin = { fp: v.server.fp, serverPk: v.server.server_pk_b64 };
const frame = { challenge: v.challenge_b64, server_sig: v.server_sig_b64, server_pk: v.server.server_pk_b64 };

describe("device identity (FEATURES C.qr-pairing)", () => {
  it("device_id and fp are sha256(pubkey)[0:16] in hex", async () => {
    expect(await deviceIdFor(unb64(v.device.pubkey_b64))).toBe(v.device.device_id);
    expect(await deviceIdFor(unb64(v.server.server_pk_b64))).toBe(v.server.fp);
  });

  it("a signer from a seed has the vector's public key and signs deterministically", async () => {
    const s = await signerFromSeed(hex(v.device.seed_hex));
    expect(b64(s.publicKey)).toBe(v.device.pubkey_b64);
    expect(b64(await s.sign(unb64(v.challenge_b64)))).toBe(v.challenge_sig_b64);
  });
});

describe("hello frames", () => {
  it("pairing hello carries the code and the raw 32-byte public key", async () => {
    const s = await signerFromSeed(hex(v.device.seed_hex));
    expect(pairHello(s, { name: "Laptop", pairCode: "123456", kind: "laptop", platform: "linux", machineId: "m1" })).toEqual({
      hello: true,
      device_pubkey: v.device.pubkey_b64,
      name: "Laptop",
      pair_code: "123456",
      kind: "laptop",
      platform: "linux",
      machine_id: "m1",
    });
  });

  it("reconnect hello carries a 32-byte client nonce and no code", async () => {
    const s = await signerFromSeed(hex(v.device.seed_hex));
    const h = reconnectHello(s, { name: "Laptop", clientNonce: unb64(v.client_nonce_b64), kind: "laptop", platform: "linux", machineId: "m1" });
    expect(h).toMatchObject({ hello: true, device_pubkey: v.device.pubkey_b64, client_nonce: v.client_nonce_b64 });
    expect(h).not.toHaveProperty("pair_code");
  });

  it("the challenge answer is {sig: ed25519(challenge)}", async () => {
    const s = await signerFromSeed(hex(v.device.seed_hex));
    expect(await challengeResponse(s, v.challenge_b64)).toEqual({ sig: v.challenge_sig_b64 });
  });
});

describe("server proof (FEATURES C.reconnect-auth)", () => {
  const nonce = unb64(v.client_nonce_b64);

  it("accepts server_sig over cindro-server-auth-v1 + nonce + challenge from the pinned key", async () => {
    await expect(verifyServer(frame, pin, nonce)).resolves.toEqual({ ok: true });
  });

  it("rejects a forged signature", async () => {
    const forged = { ...frame, server_sig: v.challenge_sig_b64 };
    await expect(verifyServer(forged, pin, nonce)).resolves.toEqual({ ok: false, reason: "bad_server_sig" });
  });

  it("a different server key is an fp mismatch, even if its signature is valid", async () => {
    const other = { ...frame, server_pk: v.device.pubkey_b64 };
    await expect(verifyServer(other, pin, nonce)).resolves.toEqual({ ok: false, reason: "fp_mismatch" });
  });

  it("a challenge without server proof is refused", async () => {
    await expect(verifyServer({ challenge: v.challenge_b64 }, pin, nonce)).resolves.toEqual({ ok: false, reason: "no_server_proof" });
  });

  it("an fp mismatch blocks a desktop client and only warns a phone", () => {
    expect(fpMismatchAction("client")).toBe("blocked");
    expect(fpMismatchAction("phone")).toBe("warn");
  });
});

describe("terminal states (ARCHITECTURE 4.3)", () => {
  it("revoked, not-paired and bad-signature closes are terminal and wipe launcher previews", () => {
    for (const r of ["device revoked", "not paired", "bad signature"]) {
      expect(classifyClose(r)).toEqual({ terminal: true, wipePreviews: true });
    }
  });

  // Corrected: a kill switch keeps the device paired (DeviceServer E11.02) and Android retries.
  it("a kill switch wipes launcher previews but is not terminal: retry with backoff", () => {
    expect(classifyClose("device stopped by a kill switch")).toEqual({ terminal: false, wipePreviews: true });
  });

  it("close reasons and handshake errors match the shared vectors", () => {
    for (const c of v.closes) expect(classifyClose(c.reason), c.reason).toEqual({ terminal: c.terminal, wipePreviews: c.wipe_previews });
    for (const c of v.handshake_errors) expect(classifyHandshakeError(c.code), c.code).toEqual({ terminal: c.terminal, wipePreviews: c.wipe_previews });
  });

  it("a bad code or key is terminal but leaves previews alone; anything else retries", () => {
    expect(classifyClose("bad pair code")).toEqual({ terminal: true, wipePreviews: false });
    expect(classifyClose("bad pubkey")).toEqual({ terminal: true, wipePreviews: false });
    expect(classifyClose("missed heartbeats")).toEqual({ terminal: false, wipePreviews: false });
    expect(classifyClose("")).toEqual({ terminal: false, wipePreviews: false });
  });

  it("id-0 handshake errors map the same way", () => {
    for (const c of ["not_paired", "bad_signature", "bad_pair_code", "bad_pubkey"]) expect(classifyHandshakeError(c).terminal).toBe(true);
    expect(classifyHandshakeError("not_paired").wipePreviews).toBe(true);
    expect(classifyHandshakeError("unauthorized").terminal).toBe(false);
  });
});

describe("device backoff", () => {
  it("is 500 ms doubling to 15 s with ±20% jitter (shared vectors)", () => {
    for (const c of v.device_backoff) expect(deviceBackoff(c.attempt, () => c.r)).toBeCloseTo(c.ms, 6);
  });
});

describe("pairing trusts the QR fp (FEATURES C.qr-pairing; Android PairingViewModel)", () => {
  const ack = { ok: true, paired: true, device_id: v.device.device_id, fp: v.server.fp, server_pk: v.server.server_pk_b64, capabilities: {} };

  it("parses the devices.pair_start payload (PairingManager's jarvis://pair?host&code&fp)", () => {
    for (const c of v.pair_payloads) expect(parsePairPayload(c.raw)).toEqual(c.want);
  });

  it("pins the QR fp when the ack agrees, and trusts on first use only without a QR", async () => {
    await expect(acceptPairAck(ack, { expectedFp: v.server.fp, role: "client" })).resolves.toEqual({ ok: true, pin, deviceId: v.device.device_id, fpWarning: false });
    await expect(acceptPairAck(ack, { expectedFp: null, role: "client" })).resolves.toEqual({ ok: true, pin, deviceId: v.device.device_id, fpWarning: false });
  });

  it("a client refuses an ack that disagrees with the QR fp, or whose fp is not its key's", async () => {
    await expect(acceptPairAck(ack, { expectedFp: "ffffffffffffffff", role: "client" })).resolves.toEqual({ ok: false, reason: "fp_mismatch" });
    const lying = { ...ack, fp: "ffffffffffffffff" };
    await expect(acceptPairAck(lying, { expectedFp: "ffffffffffffffff", role: "client" })).resolves.toEqual({ ok: false, reason: "fp_mismatch" });
    await expect(acceptPairAck(lying, { expectedFp: null, role: "client" })).resolves.toEqual({ ok: false, reason: "fp_mismatch" });
  });

  it("a phone keeps the QR pin and is warned", async () => {
    await expect(acceptPairAck(ack, { expectedFp: "ffffffffffffffff", role: "phone" })).resolves.toEqual({
      ok: true,
      pin: { fp: "ffffffffffffffff", serverPk: v.server.server_pk_b64 },
      deviceId: v.device.device_id,
      fpWarning: true,
    });
  });

  it("an ack that is not a pairing, or has an undecodable key, is a protocol error", async () => {
    await expect(acceptPairAck({ ...ack, paired: false }, { expectedFp: null, role: "client" })).resolves.toEqual({ ok: false, reason: "protocol" });
    await expect(acceptPairAck({ ...ack, server_pk: "not base64 !!" }, { expectedFp: null, role: "client" })).resolves.toEqual({ ok: false, reason: "protocol" });
    await expect(acceptPairAck({ ...ack, fp: 7 }, { expectedFp: null, role: "client" })).resolves.toEqual({ ok: false, reason: "protocol" });
  });
});

describe("hardening", () => {
  const nonce = unb64(v.client_nonce_b64);

  it("verifyPresented checks the proof against the key the server presents, whatever was pinned", async () => {
    await expect(verifyPresented(frame, nonce)).resolves.toBe(true);
    await expect(verifyPresented({ ...frame, server_sig: v.challenge_sig_b64 }, nonce)).resolves.toBe(false);
    await expect(verifyPresented({ ...frame, server_pk: v.device.pubkey_b64 }, nonce)).resolves.toBe(false);
    await expect(verifyPresented({ challenge: v.challenge_b64 }, nonce)).resolves.toBe(false);
  });

  it("signerFromSeed signs with a key that cannot be exported, so the seed cannot be read back", async () => {
    const sign = vi.spyOn(crypto.subtle, "sign");
    try {
      const s = await signerFromSeed(hex(v.device.seed_hex));
      await s.sign(unb64(v.challenge_b64));
      const key = sign.mock.calls[0]?.[1] as CryptoKey;
      expect(key.extractable).toBe(false);
      await expect(crypto.subtle.exportKey("pkcs8", key)).rejects.toThrow();
    } finally {
      sign.mockRestore();
    }
  });
});
