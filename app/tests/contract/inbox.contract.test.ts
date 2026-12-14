/**
 * S09 live: the Inbox's methods against a real jarvisd through the app's own schemas (WsLink.call
 * parses every answer). Set JARVISD.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../../src/protocol/contractA/methods";
import { WsLink } from "../../src/protocol/link/WsLink";
import { startJarvisd, type Jarvisd } from "./harness/jarvisd";
import { trackFailures } from "./harness/failures";
import { untilEvent } from "./harness/session";

const failed = trackFailures();
let d: Jarvisd | undefined;
let admin: WsLink | undefined;
let engine: WsLink | undefined;
let forge = "";
let forgeSid = "";

beforeAll(async () => {
  d = await startJarvisd({});
  admin = new WsLink({ url: d.url, token: d.adminToken });
  await admin.connect();
  engine = new WsLink({ url: d.url, token: d.engineToken });
  await engine.connect();
  const hired = (await admin.callRaw("bots.hire", { bot: { name: "Forge", personality: "Fixes builds", voice_id: "" } })) as { bot: { id: string } };
  forge = hired.bot.id;
  forgeSid = ((await admin.callRaw("bots.standing", { id: forge })) as { session_id: string }).session_id;
}, 90_000);

afterAll(async () => {
  engine?.close();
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

describe("S09 methods against a live jarvisd", () => {
  it("notify: a sent alert is listed, acked once, and announced", async () => {
    const event = untilEvent(link(), "notify.event", () => true, 10_000);
    await link().callRaw("notify.send", { title: "Build broke", body: "CI is red on main", urgency: "high", kind: "alert" });
    await event;
    const before = await link().call("notify.list", { limit: 20 });
    const row = before.notifications.find((n) => n.title === "Build broke");
    expect(row).toMatchObject({ kind: "alert", state: "sent", agent: "exec" });
    await expect(link().call("notify.ack", { id: row?.id ?? -1 })).resolves.toMatchObject({ ok: true });
    const after = await link().call("notify.list", { limit: 20 });
    expect(after.notifications.find((n) => n.id === row?.id)?.state).toBe("acked");
  });

  it("proactive items list; an unknown item is not_found", async () => {
    const items = await link().call("proactive.items.list", {});
    expect(Array.isArray(items.items)).toBe(true);
    expect(await codeOf(link().call("proactive.items.act", { id: 999_999, action: "later" }))).toBe("not_found");
  });

  it("reviews list; an unknown proposal is not_found", async () => {
    const r = await link().call("review.list", { state: "pending" });
    expect(Array.isArray(r.proposals)).toBe(true);
    expect(await codeOf(link().call("review.approve", { id: 999_999 }))).toBe("not_found");
    expect(await codeOf(link().call("review.reject", { id: 999_999 }))).toBe("not_found");
  });

  it("a bot's message reaches the user's inbox with its name; the thread reads, a reply lands, ack holds", async () => {
    if (!engine) throw new Error("no engine link");
    const sent = (await engine.callRaw("inbox.send", { to: "user", body: "CI is green again.", session_id: forgeSid })) as { thread: string };
    const list = await link().call("inbox.list", {});
    const msg = list.messages.find((m) => m.body === "CI is green again.");
    expect(msg).toMatchObject({ from: forge, sender_name: "Forge", thread: sent.thread });
    const thread = await link().call("inbox.thread", { thread: sent.thread });
    expect(thread.messages.map((m) => m.body)).toContain("CI is green again.");
    const reply = await link().call("inbox.send", { to: forge, body: "Thanks!", thread: sent.thread });
    expect(reply.thread).toBe(sent.thread);
    await expect(link().call("inbox.ack", { id: msg?.id ?? -1 })).resolves.toMatchObject({ ok: true });
    expect(await codeOf(link().call("inbox.send", { to: forge, body: "" }))).toBe("bad_request");
  });

  it("phone calls list with no phone server is empty and not reachable", async () => {
    const calls = await link().call("phone.calls.list", {});
    expect(calls.reachable).toBe(false);
    expect(calls.recent).toEqual([]);
  });
});
