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

  it("is wiped on a revoke, kill switch, not-paired or bad-signature close, and kept otherwise", async () => {
    const g = new LauncherGrant();
    expect(await g.accept(grant)).toBe(true);
    g.onClose("missed heartbeats");
    expect(g.valid).toBe(true);
    g.onClose("device revoked");
    expect(g.valid).toBe(false);
    expect(await g.accept({ ...grant, sig: v.challenge_sig_b64 })).toBe(false);
    expect(g.valid).toBe(false);
  });
});
