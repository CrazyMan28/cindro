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
let forge = "";

beforeAll(async () => {
  d = await startJarvisd({});
  admin = new WsLink({ url: d.url, token: d.adminToken });
  await admin.connect();
  const hired = (await admin.callRaw("bots.hire", { bot: { name: "Forge", personality: "Fixes builds", voice_id: "" } })) as { bot: { id: string } };
  forge = hired.bot.id;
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

  it("a thread to a bot: send, read it back, list it in the bot's mailbox; the user's own mailbox parses", async () => {
    // A bot can't message the user from this harness (a talker has conversation tools only, a
    // mock worker none), so this drives the same methods from the user's side.
    const sent = await link().call("inbox.send", { to: forge, body: "Can you look at CI?" });
    expect(sent.thread).toMatch(/^t-/);
    const reply = await link().call("inbox.send", { to: forge, body: "Thanks!", thread: sent.thread });
    expect(reply.thread).toBe(sent.thread);
    const thread = await link().call("inbox.thread", { thread: sent.thread });
    expect(thread.messages.map((m) => m.body)).toEqual(["Can you look at CI?", "Thanks!"]);
    const theirs = await link().call("inbox.list", { agent: forge });
    expect(theirs.messages.find((m) => m.id === sent.id)).toMatchObject({ from: "user", to_agent: forge, thread: sent.thread });
    const mine = await link().call("inbox.list", {});
    expect(Array.isArray(mine.messages)).toBe(true);
    await expect(link().call("inbox.ack", { id: 0 })).resolves.toMatchObject({ ok: false });
    expect(await codeOf(link().call("inbox.send", { to: forge, body: "" }))).toBe("bad_request");
  });

  it("phone calls list with no phone server is empty and not reachable", async () => {
    const calls = await link().call("phone.calls.list", {});
    expect(calls.reachable).toBe(false);
    expect(calls.recent).toEqual([]);
  });
});
