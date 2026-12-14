/**
 * F13 live: the desktop phone bridge's Core side against a real jarvisd. With no phone set up
 * (the harness default) phone.http and phone.ws.send answer phone_not_configured. With a fake
 * agent-phone server on loopback (tests/contract/fakePhone.ts, written into the harness HOME's
 * phone.env), Core's own ext-100 socket comes up and the bridge's actions reach the server as
 * frames written by Core (phone.ws.send).
 */
import { afterEach, describe, expect, it } from "vitest";
import "../../src/protocol/contractA/methods/phone";
import { CorePhoneBridge } from "../../src/protocol/agentPhone/CorePhoneBridge";
import { WsLink } from "../../src/protocol/link/WsLink";
import { memoryStore } from "../../src/protocol/outbox";
import { startJarvisd, type Jarvisd, type JarvisdOpts } from "./harness/jarvisd";
import { phoneHome, startFakePhone, type FakePhone } from "./fakePhone";

let d: Jarvisd | undefined;
let link: WsLink | undefined;
let phone: FakePhone | undefined;
afterEach(async () => {
  link?.close();
  await d?.stop();
  await phone?.close();
  link = undefined;
  d = undefined;
  phone = undefined;
});

async function open(opts: JarvisdOpts = {}): Promise<WsLink> {
  d = await startJarvisd(opts);
  link = new WsLink({ url: d.url, token: d.adminToken, outbox: memoryStore() });
  await link.connect();
  return link;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(ok: () => boolean, ms = 15_000): Promise<void> {
  for (let t = 0; t < ms && !ok(); t += 50) await sleep(50);
  expect(ok()).toBe(true);
}

describe("phone against live jarvisd", () => {
  it("phone.event.subscribe answers subscribed and whether Core's phone bridge is up", async () => {
    const l = await open();
    const on = await l.call("phone.event.subscribe", { on: true });
    expect(on).toMatchObject({ ok: true, subscribed: true });
    expect(typeof on.bridge_connected).toBe("boolean");
    expect(on.bridge_ready).toBe(false);
    await expect(l.call("phone.event.subscribe", { on: false })).resolves.toMatchObject({ subscribed: false });
  });

  it("CorePhoneBridge starts over the real link", async () => {
    const l = await open();
    const b = new CorePhoneBridge(l);
    await b.start();
    expect(["online", "offline"]).toContain(b.state().connection);
    b.stop();
  });

  it("with no phone set up, phone.http is phone_not_configured", async () => {
    const l = await open();
    await expect(l.call("phone.http", { method: "GET", path: "/health" })).rejects.toMatchObject({ code: "phone_not_configured" });
    const b = new CorePhoneBridge(l);
    await expect(b.messages()).rejects.toMatchObject({ name: "PhoneError", code: "phone_not_configured" });
  });

  it("phone.ws.send refuses a frame Core may not write, and with no phone set up is phone_not_configured", async () => {
    const l = await open();
    await expect(l.call("phone.ws.send", { frame: { type: "auth", token: "t", extension: "100", clientType: "device" } })).rejects.toMatchObject({ code: "bad_request" });
    await expect(l.call("phone.ws.send", { frame: { type: "dial", fromExtension: "101", toExtension: "100" } })).rejects.toMatchObject({ code: "bad_request" });
    await expect(l.call("phone.ws.send", { frame: { type: "dial", fromExtension: "100", toExtension: "101" } })).rejects.toMatchObject({ code: "phone_not_configured" });
    const b = new CorePhoneBridge(l);
    await expect(b.end("c1")).rejects.toMatchObject({ name: "PhoneError", code: "phone_not_configured" });
  });

  it("phone.http refuses Core's admin routes", async () => {
    const l = await open();
    await expect(l.call("phone.http", { method: "GET", path: "/api/agents/a1/tokens" })).rejects.toMatchObject({ code: "forbidden" });
    await expect(l.call("phone.http", { method: "POST", path: "/mcp", body: {} })).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("phone against live jarvisd and a fake phone server", () => {
  it("GET /health answers 200 through phone.http", async () => {
    phone = await startFakePhone();
    const l = await open({ files: phoneHome(phone) });
    await expect(l.call("phone.http", { method: "GET", path: "/health" })).resolves.toMatchObject({ status: 200, data: { ok: true } });
    expect(phone.http).toContain("GET /health");
  });

  it("the bridge goes online with Core's socket and its actions are frames Core writes", async () => {
    phone = await startFakePhone();
    const p = phone;
    const l = await open({ files: phoneHome(p) });
    const b = new CorePhoneBridge(l);
    await b.start();
    await until(() => b.state().connection === "online");

    await b.dial("101", "From the app");
    await until(() => p.frames.length === 1);
    expect(p.frames[0]).toEqual({ type: "dial", fromExtension: "100", toExtension: "101", reason: "From the app" });

    p.push({ type: "incoming_call", call: { id: "c7", from_extension: "101", to_extension: "100", state: "ringing", reason: null, urgency: "normal", session_id: null } });
    await until(() => b.state().incoming === "c7");
    await b.accept("c7");
    await b.say("c7", "check the build");
    await b.end("c7");
    await until(() => p.frames.length === 4);
    expect(p.frames.slice(1)).toEqual([
      { type: "call_accept", callId: "c7", extension: "100" },
      { type: "call_message", callId: "c7", fromExtension: "100", content: "check the build" },
      { type: "call_end", callId: "c7", extension: "100" },
    ]);
    expect(b.state().calls.c7?.lines).toEqual([{ from: "100", text: "check the build", mine: true }]);
    b.stop();
  });
});
