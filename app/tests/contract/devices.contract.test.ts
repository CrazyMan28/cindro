/**
 * P04 live: the Devices and Coding agents methods against a real jarvisd through the app's own
 * schemas (WsLink.call parses every answer). Pairs a test computer over Contract C. Set JARVISD.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../../src/protocol/contractA/methods";
import { pairCode } from "../../src/protocol/contractA/methods/devices";
import { WsLink } from "../../src/protocol/link/WsLink";
import { hostOf } from "../../src/services/devices";
import { pairTestDevice } from "./harness/devicePair";
import { trackFailures } from "./harness/failures";
import { startJarvisd, type Jarvisd } from "./harness/jarvisd";
import { untilEvent } from "./harness/session";

const failed = trackFailures();
let d: Jarvisd | undefined;
let admin: WsLink | undefined;

beforeAll(async () => {
  d = await startJarvisd({});
  admin = new WsLink({ url: d.url, token: d.adminToken });
  await admin.connect();
}, 90_000);

afterAll(async () => {
  admin?.close();
  await d?.stop({ failed: failed() });
});

const link = () => {
  if (!admin) throw new Error("jarvisd did not start (see beforeAll)");
  return admin;
};

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return (e as { code?: string }).code ?? String(e);
  }
};

describe("P04 methods against a live jarvisd", () => {
  it("a phone code comes with a QR, a pairing link and five minutes", async () => {
    const before = Date.now();
    const r = await link().call("devices.pair_start", { role: "phone" });
    expect(r.code).toMatch(/^\d{6}$/);
    expect(r.qr_svg).toMatch(/^<svg[\s\S]*<path/);
    expect(r.payload).toMatch(/^jarvis:\/\/pair\?/);
    expect(r.expires_at - before).toBeGreaterThan(4 * 60_000);
    expect(r.expires_at - before).toBeLessThanOrEqual(5 * 60_000 + 5_000);
  });

  it("a computer's code carries this Core's address", async () => {
    const r = await link().call("devices.pair_start", { role: "client" });
    expect(hostOf(r.payload)).not.toBe("");
  });

  it("the browser extension's code", async () => {
    const r = await link().call("extension.pair_start", {});
    expect(r.code).toMatch(/^\d{6}$/);
    expect(r.expires_at).toBeGreaterThan(Date.now());
  });

  it("pair a computer, change what bots may use there, then forget it", async () => {
    if (!d) throw new Error("no jarvisd");
    const { code } = await link().call("devices.pair_start", { role: "client" });
    const changed = untilEvent(link(), "devices.changed", () => true, 15_000);
    const paired = await pairTestDevice({ devicePort: d.devicePort, code, name: "Contract laptop", kind: "laptop", role: "client" });
    await changed;
    const overview = await link().call("devices.overview", {});
    expect(overview.devices.map((x) => x.id)).toContain(paired.deviceId);
    const before = await link().call("devices.lend.get", { device_id: paired.deviceId });
    expect(before.lend?.files).toBe(false);
    const set = await link().call("devices.lend.set", { device_id: paired.deviceId, patch: { files: true } });
    expect(set.needs_approval).not.toBe(true);
    expect(set.lend?.files).toBe(true);
    await expect(link().call("devices.revoke", { id: paired.deviceId })).resolves.toMatchObject({ ok: true });
    const after = await link().call("devices.overview", {});
    expect(after.devices.map((x) => x.id)).not.toContain(paired.deviceId);
  });

  it("lend.set on a device Core doesn't know is refused", async () => {
    expect(await codeOf(link().call("devices.lend.set", { device_id: "nobody", patch: { files: true } }))).not.toBe("ok");
  });

  it("coding agents parse; a fresh Core has no computer to code on", async () => {
    const r = await link().call("coding.agents", {});
    expect(Array.isArray(r.devices)).toBe(true);
  });

  it("Install and Sign in on a computer Core doesn't know are refused with not_found", async () => {
    expect(await codeOf(link().call("coding.install", { device_id: "nobody", agent: "codex" }))).toBe("not_found");
    expect(await codeOf(link().call("coding.login", { device_id: "nobody", agent: "claude_code" }))).toBe("not_found");
  });

  it("an agent Core doesn't have is a bad request", async () => {
    expect(await codeOf(link().call("coding.install", { device_id: "nobody", agent: "emacs" }))).toBe("bad_request");
  });

  it("a held pair code's answer parses: no code, an approval id (the app waits on it)", () => {
    const held = { needs_approval: true, pending_approval: true, applied: false, state: "awaiting_authorization", approval_id: "sec_1" };
    expect(pairCode.safeParse(held).success).toBe(true);
  });

  it("Sharing answers only on a Windows computer that can share", async () => {
    expect(await codeOf(link().call("mcp.provider.self.status", {}))).toBe("forbidden");
  });
});
