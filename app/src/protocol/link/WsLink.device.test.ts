import { afterEach, describe, expect, it, vi } from "vitest";
import v from "../../../tests/vectors/handshake.json";
import { startFakeDevice, type FakeDevice } from "../../../tests/contract/fakeDevice";
import { CoreError, errorCopy } from "../contractA/errors";
import { deviceBackoff, deviceIdFor, signerFromSeed, type Pin, type Role } from "../contractC/handshake";
import { FakeCore, FakeLink } from "./FakeLink";
import { WsLink } from "./WsLink";

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const pin: Pin = { fp: v.server.fp, serverPk: v.server.server_pk_b64 };
const info = { name: "Laptop", kind: "laptop", platform: "linux", machineId: "m1" };

const timers = () => {
  const delays: number[] = [];
  const fire: (() => void)[] = [];
  return {
    delays,
    runNext: () => fire.shift()?.(),
    schedule: (fn: () => void, ms: number) => {
      delays.push(ms);
      fire.push(fn);
      return () => undefined;
    },
  };
};

async function otherPin(): Promise<Pin> {
  const other = await signerFromSeed(new Uint8Array(32).fill(3));
  const serverPk = Buffer.from(other.publicKey).toString("base64");
  return { fp: await deviceIdFor(other.publicKey), serverPk };
}

describe("WsLink device mode (Contract C, ARCHITECTURE 3 and 4.3)", () => {
  let d: FakeDevice | undefined;
  let link: WsLink | undefined;
  afterEach(async () => {
    link?.close();
    await d?.close();
  });

  const make = async (role: Role, extra: { pin?: Pin; confirm?: (r: string) => Promise<boolean>; schedule?: ReturnType<typeof timers>["schedule"] } = {}) => {
    const signer = await signerFromSeed(crypto.getRandomValues(new Uint8Array(32)));
    const device = role === "phone"
      ? { signer, pin: extra.pin ?? pin, info, role, confirm: extra.confirm ?? (() => Promise.resolve(true)) }
      : { signer, pin: extra.pin ?? pin, info, role };
    return new WsLink({ url: d?.url ?? "", device, random: () => 0.5, schedule: extra.schedule });
  };

  it("an admin link has the admin role and no capability map", () => {
    const l = new FakeLink(new FakeCore());
    expect(l.role).toBe("admin");
    expect(l.capabilities).toBeNull();
  });

  it("does the signed handshake, then speaks Contract A with the role and map from the ack", async () => {
    d = await startFakeDevice();
    d.core.handle("ping", () => ({ pong: true }));
    link = await make("client");
    await link.connect();
    expect(link.state).toBe("connected");
    expect(link.role).toBe("client");
    expect(link.capabilities?.get("session.list")).toBe("read");
    expect(link.capabilities?.get("auth.approve")).toBe("biometric");
    expect(link.fpWarning).toBe(false);
    await expect(link.callRaw("ping")).resolves.toEqual({ pong: true });
    await vi.waitFor(() => { expect(link?.launcherGrant.valid).toBe(true); });
  });

  it("heartbeats on its own: the first at once, then at the ack's interval", async () => {
    d = await startFakeDevice();
    d.core.handle("device.heartbeat", () => ({ ok: true, next_heartbeat_ms: 1000 }));
    link = await make("client");
    await link.connect();
    await vi.waitFor(() => { expect(d?.core.seen("device.heartbeat")).toHaveLength(1); });
    await vi.waitFor(() => { expect(d?.core.seen("device.heartbeat")).toHaveLength(2); }, { timeout: 2500 });
    link.close();
    const sent = d.core.seen("device.heartbeat").length;
    await tick(1200);
    expect(d.core.seen("device.heartbeat")).toHaveLength(sent);
  });

  it("skips events Core pushes before the challenge and the ack", async () => {
    d = await startFakeDevice({ events: true });
    link = await make("client");
    await link.connect();
    expect(link.state).toBe("connected");
  });

  it("a phone asks for the fingerprint before a biometric call; a declined one is never sent", async () => {
    d = await startFakeDevice();
    d.core.handle("auth.approve", () => ({ ok: true }));
    const confirm = vi.fn(() => Promise.resolve(false));
    link = await make("phone", { confirm });
    await link.connect();
    const err = await link.callRaw("auth.approve", { challenge_id: "c1" }, { reason: "Approve sign-in" }).catch((e: unknown) => e);
    expect((err as CoreError).code).toBe("not_confirmed");
    expect(confirm).toHaveBeenCalledWith("Approve sign-in");
    expect(d.core.seen("auth.approve")).toEqual([]);
    confirm.mockResolvedValue(true);
    await expect(link.callRaw("auth.approve", { challenge_id: "c1" })).resolves.toEqual({ ok: true });
    expect(d.core.seen("auth.approve")).toHaveLength(1);
  });

  it("a method missing from the map is sent, and a client is never asked", async () => {
    d = await startFakeDevice();
    d.core.handle("status.get", () => ({ up: true }));
    d.core.handle("auth.approve", () => ({ ok: true }));
    link = await make("client");
    await link.connect();
    await expect(link.callRaw("status.get")).resolves.toEqual({ up: true });
    await expect(link.callRaw("auth.approve", {})).resolves.toEqual({ ok: true });
  });

  it("forbidden reads as host-only for a remote role, not as a missing admin key", async () => {
    d = await startFakeDevice();
    d.core.handle("devices.revoke", () => ({ error: { code: "forbidden", message: "host only" } }));
    link = await make("client");
    await link.connect();
    const err = (await link.callRaw("devices.revoke", { id: "x" }).catch((e: unknown) => e)) as CoreError;
    expect(err.code).toBe("forbidden");
    expect(err.copy).toEqual(errorCopy("forbidden", { role: "client" }));
    expect(err.copy.what).not.toBe(errorCopy("forbidden").what);
  });

  it("a client refuses a changed server key: blocked, no retry", async () => {
    d = await startFakeDevice();
    const t = timers();
    link = await make("client", { pin: await otherPin(), schedule: t.schedule });
    const err = (await link.connect().catch((e: unknown) => e)) as CoreError;
    expect(err.code).toBe("fp_mismatch");
    expect(err.copy.fix.action).toBe("pair_again");
    expect(err.copy.what).not.toBe(errorCopy("unknown").what);
    expect(link.state).toBe("blocked");
    expect(link.blockedReason).toBe("fp_mismatch");
    await tick(30);
    expect(t.delays).toEqual([]);
  });

  it("a phone connects with a warning and no grant; a forged proof still blocks it", async () => {
    d = await startFakeDevice();
    link = await make("phone", { pin: await otherPin() });
    await link.connect();
    expect(link.state).toBe("connected");
    expect(link.fpWarning).toBe(true);
    expect(link.launcherGrant.valid).toBe(false);
    link.close();
    d.plan({ kind: "forge" });
    link = await make("phone", { pin: await otherPin() });
    expect(((await link.connect().catch((e: unknown) => e)) as CoreError).code).toBe("bad_server_sig");
    expect(link.state).toBe("blocked");
  });

  it("a revoke is terminal: blocked, the grant wiped, nothing scheduled", async () => {
    d = await startFakeDevice();
    const t = timers();
    link = await make("client", { schedule: t.schedule });
    await link.connect();
    await vi.waitFor(() => { expect(link?.launcherGrant.valid).toBe(true); });
    d.closeAll("device revoked");
    await vi.waitFor(() => { expect(link?.state).toBe("blocked"); });
    expect(link.blockedReason).toBe("revoked");
    expect(link.launcherGrant.valid).toBe(false);
    expect(t.delays).toEqual([]);
  });

  it("missed heartbeats retries with the device backoff and a fresh nonce", async () => {
    d = await startFakeDevice();
    const t = timers();
    link = await make("client", { schedule: t.schedule });
    await link.connect();
    d.closeAll("missed heartbeats");
    await vi.waitFor(() => { expect(link?.state).toBe("offline"); });
    expect(t.delays).toEqual([deviceBackoff(0, () => 0.5)]);
    t.runNext();
    await vi.waitFor(() => { expect(link?.state).toBe("connected"); });
    expect(d.nonces).toHaveLength(2);
    expect(d.nonces[0]).not.toBe(d.nonces[1]);
  });

  it("a kill switch wipes the grant but retries", async () => {
    d = await startFakeDevice();
    const t = timers();
    link = await make("client", { schedule: t.schedule });
    await link.connect();
    await vi.waitFor(() => { expect(link?.launcherGrant.valid).toBe(true); });
    d.closeAll("device stopped by a kill switch");
    await vi.waitFor(() => { expect(link?.state).toBe("offline"); });
    expect(link.launcherGrant.valid).toBe(false);
    expect(t.delays).toHaveLength(1);
  });

  it("an id-0 not_paired refusal blocks", async () => {
    d = await startFakeDevice();
    d.plan({ kind: "refuse", code: "not_paired", reason: "not paired" });
    link = await make("client");
    const err = (await link.connect().catch((e: unknown) => e)) as CoreError;
    expect(err.code).toBe("not_paired");
    expect(err.copy.fix.action).toBe("pair_again");
    expect(link.state).toBe("blocked");
    expect(link.blockedReason).toBe("not_paired");
  });

  it("an id-0 error that is not terminal goes offline and retries", async () => {
    d = await startFakeDevice();
    d.plan({ kind: "refuse", code: "no_challenge", reason: "" });
    const t = timers();
    link = await make("client", { schedule: t.schedule });
    await link.connect().catch(() => undefined);
    await vi.waitFor(() => { expect(link?.state).toBe("offline"); });
    expect(t.delays).toEqual([deviceBackoff(0, () => 0.5)]);
  });

  it("a phone device without a fingerprint prompt is refused up front", async () => {
    const signer = await signerFromSeed(new Uint8Array(32).fill(1));
    expect(() => new WsLink({ url: "ws://127.0.0.1:1/device/ws", device: { signer, pin, info, role: "phone" } as never })).toThrow(/confirm/);
  });
});
