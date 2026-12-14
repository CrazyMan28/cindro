/**
 * S08 live, as the phone: the Library's Files over `workspace.mobile.*` on the device port,
 * through the app's own WsLink in device mode and its schemas. Set JARVISD.
 */
import { createHash } from "node:crypto";
import WebSocket from "ws";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../../src/protocol/contractA/methods";
import { acceptPairAck, pairHello, parsePairPayload, signerFromSeed } from "../../src/protocol/contractC/handshake";
import { WsLink } from "../../src/protocol/link/WsLink";
import { startJarvisd, type Jarvisd } from "./harness/jarvisd";
import { trackFailures } from "./harness/failures";
import { rawText } from "./text";

const failed = trackFailures();
let d: Jarvisd | undefined;
let admin: WsLink | undefined;
let phone: WsLink | undefined;
let forge = "";

/** Pairs a fresh phone over the device port and returns what its WsLink needs. */
async function pairPhone(j: Jarvisd, a: WsLink) {
  const signer = await signerFromSeed(crypto.getRandomValues(new Uint8Array(32)));
  const started = (await a.callRaw("devices.pair_start", { role: "phone" })) as { code: string; payload: string };
  const qr = parsePairPayload(started.payload);
  const info = { name: "panel phone", kind: "phone", platform: "linux", machineId: `p-${String(Math.random())}` };
  const ws = new WebSocket(`ws://127.0.0.1:${String(j.devicePort)}/device/ws`);
  await new Promise((ok, fail) => {
    ws.once("open", ok);
    ws.once("error", fail);
  });
  const ack = new Promise<Record<string, unknown>>((r) => { ws.once("message", (m) => { r(JSON.parse(rawText(m)) as Record<string, unknown>); }); });
  ws.send(JSON.stringify(pairHello(signer, { ...info, pairCode: started.code })));
  const accepted = await acceptPairAck(await ack, { expectedFp: qr?.fp ?? null, role: "phone" });
  ws.close();
  if (!accepted.ok) throw new Error(`pairing refused: ${accepted.reason}`);
  return { signer, pin: accepted.pin, info };
}

beforeAll(async () => {
  d = await startJarvisd({});
  admin = new WsLink({ url: d.url, token: d.adminToken });
  await admin.connect();
  const hired = (await admin.callRaw("bots.hire", { bot: { name: "Forge", personality: "Fixes builds", voice_id: "" } })) as { bot: { id: string } };
  forge = hired.bot.id;
  const { signer, pin, info } = await pairPhone(d, admin);
  phone = new WsLink({ url: `ws://127.0.0.1:${String(d.devicePort)}/device/ws`, device: { signer, pin, info, role: "phone", confirm: () => Promise.resolve(false) } });
  await phone.connect();
}, 90_000);

afterAll(async () => {
  phone?.close();
  admin?.close();
  await d?.stop({ failed: failed() });
});

const links = () => {
  if (!admin || !phone) throw new Error("jarvisd did not start (see beforeAll)");
  return { admin, phone };
};

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return (e as { code?: string }).code ?? String(e);
  }
};

const rootOf = async () => {
  const { roots } = await links().phone.call("workspace.mobile.roots", {});
  const root = roots.find((r) => r.owner === forge);
  if (!root) throw new Error(`no mobile root for ${forge}: ${JSON.stringify(roots)}`);
  return root;
};

describe("S08 Files on the phone, against a live jarvisd", () => {
  it("lists the bot's own root", async () => {
    const root = await rootOf();
    expect(root.id).not.toBe("");
  });

  it("uploads create-only: the same name again is a conflict", async () => {
    const root = await rootOf();
    await expect(links().phone.call("workspace.mobile.upload", { root_id: root.id, directory: "", name: "a.txt", data_b64: btoa("hello world") })).resolves.toBeDefined();
    expect(await codeOf(links().phone.call("workspace.mobile.upload", { root_id: root.id, directory: "", name: "a.txt", data_b64: btoa("again") }))).toBe("conflict");
  });

  it("reads a file back with a sha256 that matches its bytes", async () => {
    const root = await rootOf();
    const r = await links().phone.call("workspace.mobile.read", { root_id: root.id, path: "a.txt" });
    const bytes = Buffer.from(r.data_b64, "base64");
    expect(bytes.toString("utf8")).toBe("hello world");
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(r.sha256);
  });

  it("pages a big folder with next until it is empty", async () => {
    const root = await rootOf();
    for (let i = 0; i < 130; i++) {
      await links().admin.call("workspace.write", { bot: forge, path: `many/f${String(i).padStart(3, "0")}.txt`, data_b64: btoa(String(i)), base_sha: "" });
    }
    const names: string[] = [];
    let after = "";
    let pages = 0;
    do {
      const page = await links().phone.call("workspace.mobile.entries", { root_id: root.id, directory: "many", after });
      names.push(...page.entries.map((e) => e.name));
      after = page.next;
      pages++;
    } while (after && pages < 10);
    expect(pages).toBeGreaterThan(1);
    expect(new Set(names).size).toBe(130);
  });
});
