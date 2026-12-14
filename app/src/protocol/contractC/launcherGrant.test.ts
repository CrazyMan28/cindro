import { describe, expect, it } from "vitest";
import v from "../../../tests/vectors/handshake.json";
import { LauncherGrant, verifyLauncherGrant } from "./launcherGrant";

const grant = {
  serverPk: v.server.server_pk_b64,
  fp: v.server.fp,
  clientNonce: v.client_nonce_b64,
  challenge: v.challenge_b64,
  deviceId: v.device.device_id,
  sig: v.launcher_preview_sig_b64,
};

describe("launcher preview grant (FEATURES C.launcher-preview-widget)", () => {
  it("verifies cindro-launcher-preview-v1 + nonce + challenge + device_id against the pinned key", async () => {
    await expect(verifyLauncherGrant(grant)).resolves.toBe(true);
  });

  it("refuses a grant for another device, a forged sig, or a key that is not the pinned fp", async () => {
    await expect(verifyLauncherGrant({ ...grant, deviceId: "0000000000000000" })).resolves.toBe(false);
    await expect(verifyLauncherGrant({ ...grant, sig: v.challenge_sig_b64 })).resolves.toBe(false);
    await expect(verifyLauncherGrant({ ...grant, fp: "ffffffffffffffff" })).resolves.toBe(false);
  });

  const ack = { device_id: v.device.device_id, fp: v.server.fp };
  const offer = { ...grant, ack };

  it("is wiped on a revoke, kill switch, not-paired or bad-signature close, and kept otherwise", async () => {
    const g = new LauncherGrant();
    expect(await g.accept(offer)).toBe(true);
    g.onClose("missed heartbeats");
    expect(g.valid).toBe(true);
    g.onClose("device revoked");
    expect(g.valid).toBe(false);
    expect(await g.accept({ ...offer, sig: v.challenge_sig_b64 })).toBe(false);
    expect(g.valid).toBe(false);
  });

  it("needs the ack to name this device and the pinned fp (Android applyPreviewGrant)", async () => {
    const g = new LauncherGrant();
    expect(await g.accept({ ...offer, ack: { ...ack, fp: "ffffffffffffffff" } })).toBe(false);
    expect(await g.accept({ ...offer, ack: { ...ack, device_id: "0000000000000000" } })).toBe(false);
    expect(await g.accept({ ...offer, ack: {} })).toBe(false);
    expect(g.valid).toBe(false);
  });

  it("an ack without a grant clears the old one", async () => {
    const g = new LauncherGrant();
    expect(await g.accept(offer)).toBe(true);
    expect(await g.accept(null)).toBe(false);
    expect(g.valid).toBe(false);
    expect(await g.accept(offer)).toBe(true);
    g.clear();
    expect(g.valid).toBe(false);
  });

  it("a wiping close during verification wins over the verification's result", async () => {
    const g = new LauncherGrant();
    const pending = g.accept(offer);
    g.onClose("device revoked");
    expect(await pending).toBe(false);
    expect(g.valid).toBe(false);
  });

  it("a clear during verification wins too", async () => {
    const g = new LauncherGrant();
    const pending = g.accept(offer);
    g.clear();
    expect(await pending).toBe(false);
    expect(g.valid).toBe(false);
  });
});
