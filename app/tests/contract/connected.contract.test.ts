/**
 * P03 live test: the Connected tile's methods against a real jarvisd. Checks the shapes the
 * flow test's fixtures copy (account status `connected` → `revoked` → `connected`, Core's
 * refusals), and that a phone is refused exactly the methods the tile never asks it
 * (PHONE_UNROUTED) while every other method the tile uses is routed. Set JARVISD to a built daemon.
 */
import WebSocket from "ws";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../../src/protocol/contractA/methods";
import { CoreError } from "../../src/protocol/contractA/errors";
import { acceptPairAck, pairHello, parsePairPayload, signerFromSeed } from "../../src/protocol/contractC/handshake";
import { WsLink } from "../../src/protocol/link/WsLink";
import { PHONE_UNROUTED } from "../../src/services/connected";
import { startJarvisd, type Jarvisd } from "./harness/jarvisd";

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

/** Pairs a phone over the device port and returns a link that signs in as it. */
async function phone(): Promise<WsLink> {
  const { d, admin } = live();
  const signer = await signerFromSeed(crypto.getRandomValues(new Uint8Array(32)));
  const started = (await admin.callRaw("devices.pair_start", { role: "phone" })) as { code: string; payload: string };
  const qr = parsePairPayload(started.payload);
  const info = { name: "p03 phone", kind: "phone", platform: "android", machineId: `p03-${String(Math.random())}` };
  const ws = new WebSocket(`ws://127.0.0.1:${String(d.devicePort)}/device/ws`);
  await new Promise((ok, fail) => {
    ws.once("open", ok);
    ws.once("error", fail);
  });
  const first = new Promise<Record<string, unknown>>((r) => ws.once("message", (m: Buffer) => { r(JSON.parse(m.toString()) as Record<string, unknown>); }));
  ws.send(JSON.stringify(pairHello(signer, { ...info, pairCode: started.code })));
  const ack = await acceptPairAck(await first, { expectedFp: qr?.fp ?? null, role: "phone" });
  ws.close();
  if (!ack.ok) throw new Error(`pairing failed: ${ack.reason}`);
  const link = new WsLink({
    url: `ws://127.0.0.1:${String(d.devicePort)}/device/ws`,
    device: { signer, pin: ack.pin, info, role: "phone", confirm: () => Promise.resolve(true) },
  });
  await link.connect();
  return link;
}

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof CoreError ? e.code : String(e);
  }
}

/** Every method the tile calls, with harmless params. */
const TILE: [string, Record<string, unknown>][] = [
  ["connector.list", {}],
  ["connector.google.watch.status", {}],
  ["connector.google.watch.stop", {}],
  ["connector.revoke", { id: "canvas" }],
  ["mcp.list", {}],
  ["plugins.catalog", {}],
  ["mcp.test", { id: "nope" }],
  ["mcp.pins.list", {}],
  ["mcp.pins.approve", { server_id: "nope", tool: "nope" }],
  ["mcp.gateway.status", {}],
  ["mcp.cli_list", {}],
  ["mcp.cli_set_enabled", { brain: "claude", name: "nope", enabled: false }],
  ["connectors.list", {}],
  ["connectors.remove", { service: "nope" }],
];

describe("P03 Connected against a live jarvisd", () => {
  it("an account reads connected, then revoked (the row is kept), then connected again", async () => {
    const { admin } = live();
    const status = async () => {
      const r = (await admin.call("connector.list", {})) as { connections: { id: string; status: string }[] };
      return r.connections.find((c) => c.id === "github")?.status;
    };
    const set = (await admin.call("connector.github.token.set", { token: "ghp_contract" }, { secure: true })) as { status?: string };
    expect(set.status).toBe("connected");
    expect(await status()).toBe("connected");
    await admin.call("connector.revoke", { id: "github" });
    expect(await status()).toBe("revoked");
    await admin.call("connector.github.token.set", { token: "ghp_contract" }, { secure: true });
    expect(await status()).toBe("connected");
  });

  it("Core's refusals the tile turns into plain words", async () => {
    const { admin } = live();
    await expect(admin.call("connector.canvas.set", { base_url: "http://school.example", token: "t" }, { secure: true })).rejects.toThrow(/must be https/);
    await expect(admin.call("mcp.add", { name: "x", transport: "http", endpoint: "http://example.com/mcp" })).rejects.toThrow(/must use https/);
    await expect(admin.call("mcp.add", { name: "x", transport: "http", endpoint: "https://10.0.0.5/mcp" })).rejects.toThrow(/private/);
  });

  it("a phone is refused exactly PHONE_UNROUTED, and gets every other method the tile uses", async () => {
    const link = await phone();
    try {
      const refused: string[] = [];
      for (const [m, p] of TILE) if ((await code(link.callRaw(m, p))) === "unknown_method") refused.push(m);
      expect(refused.sort()).toEqual([...PHONE_UNROUTED].sort());
      // Key and watch calls are routed to a phone (DeviceServer's connector.* branch).
      expect(await code(link.callRaw("connector.github.token.set", { token: "ghp_phone" }, { secure: true }))).toBe("ok");
      expect(await code(link.callRaw("connector.google.watch.setup", { project: "p" }))).not.toBe("unknown_method");
    } finally {
      link.close();
    }
  });
});
