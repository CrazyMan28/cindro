/**
 * F13 live: the desktop phone bridge's Core side against a real jarvisd. The harness has no
 * agent-phone server, so phone.http answers phone_not_configured; where CINDRO_PHONE_SERVER=1
 * says the machine has one set up (the self-hosted runner), GET /health answers 200.
 */
import { afterEach, describe, expect, it } from "vitest";
import "../../src/protocol/contractA/methods/phone";
import { CorePhoneBridge } from "../../src/protocol/agentPhone/CorePhoneBridge";
import { WsLink } from "../../src/protocol/link/WsLink";
import { memoryStore } from "../../src/protocol/outbox";
import { startJarvisd, type Jarvisd } from "./harness/jarvisd";

let d: Jarvisd | undefined;
let link: WsLink | undefined;
afterEach(async () => {
  link?.close();
  await d?.stop();
  link = undefined;
});

async function open(): Promise<WsLink> {
  d = await startJarvisd();
  link = new WsLink({ url: d.url, token: d.adminToken, outbox: memoryStore() });
  await link.connect();
  return link;
}

describe("phone against live jarvisd", () => {
  it("phone.event.subscribe answers subscribed and whether Core's phone bridge is up", async () => {
    const l = await open();
    const on = await l.call("phone.event.subscribe", { on: true });
    expect(on).toMatchObject({ ok: true, subscribed: true });
    expect(typeof on.bridge_connected).toBe("boolean");
    await expect(l.call("phone.event.subscribe", { on: false })).resolves.toMatchObject({ subscribed: false });
  });

  it("CorePhoneBridge starts over the real link", async () => {
    const l = await open();
    const b = new CorePhoneBridge(l);
    await b.start();
    expect(["online", "offline"]).toContain(b.state().connection);
    b.stop();
  });

  it.skipIf(process.env.CINDRO_PHONE_SERVER === "1")("with no phone set up, phone.http is phone_not_configured", async () => {
    const l = await open();
    await expect(l.call("phone.http", { method: "GET", path: "/health" })).rejects.toMatchObject({ code: "phone_not_configured" });
    const b = new CorePhoneBridge(l);
    await expect(b.messages()).rejects.toMatchObject({ name: "PhoneError", code: "phone_not_configured" });
  });

  it.runIf(process.env.CINDRO_PHONE_SERVER === "1")("with a phone server, GET /health answers 200", async () => {
    const l = await open();
    await expect(l.call("phone.http", { method: "GET", path: "/health" })).resolves.toMatchObject({ status: 200 });
  });
});
