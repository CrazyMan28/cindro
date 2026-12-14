/**
 * S09 live: the Inbox's methods against a real jarvisd through the app's own schemas (WsLink.call
 * parses every answer). Set JARVISD.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../../src/protocol/contractA/methods";
import { WsLink } from "../../src/protocol/link/WsLink";
import { startJarvisd, type Jarvisd } from "./harness/jarvisd";
import { startMockBrain } from "./harness/mockBrain";
import { trackFailures } from "./harness/failures";
import { MOCK_MODEL, untilCalled, untilEvent } from "./harness/session";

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

/**
 * Bot to bot (S09 B1): a classic standing bot on the api brain is offered `native__inbox_send`
 * and messages the exec. The app reads that thread with `inbox.threads` and `inbox.thread`
 * through its own schemas; the user's mailbox stays empty, because Core's `inbox_send` takes
 * only bot targets (the bots-can't-message-the-user Core gap, PLAN S09 Outcome).
 */
describe("S09 a bot messages another bot", () => {
  it("Forge tells the exec; inbox.threads and inbox.thread show it; the exec's message acks", async () => {
    const brain = await startMockBrain([
      { when: (r) => r.lastUserText().includes("TELL_EXEC"), call: [{ name: "native__inbox_send", args: { to: "exec", body: "CI is green again." } }] },
    ]);
    const core = await startJarvisd({ mockBrain: brain });
    const ws = new WsLink({ url: core.url, token: core.adminToken });
    let ok = false;
    try {
      await ws.connect();
      const bot = ((await ws.callRaw("bots.hire", { bot: { name: "Forge", personality: "Fixes builds", voice_id: "" } })) as { bot: { id: string } }).bot.id;
      await ws.callRaw("bots.architecture.set", { id: bot, architecture: "classic" });
      const sid = ((await ws.callRaw("bots.standing", { id: bot })) as { session_id: string }).session_id;
      await ws.callRaw("session.switch_brain", { session_id: sid, brain: "api", model: MOCK_MODEL });
      await ws.callRaw("session.send", { session_id: sid, text: "TELL_EXEC: say CI is green" });
      const execBox = await untilCalled(() => ws.call("inbox.list", { agent: "exec" }), (r) => r.messages.some((m) => m.body === "CI is green again."), 30_000);
      const msg = execBox.messages.find((m) => m.body === "CI is green again.");
      expect(msg).toMatchObject({ from: bot, to_agent: "exec" });
      const thread = msg?.thread ?? "";
      expect(thread).toMatch(/^t-/);

      const threads = await ws.call("inbox.threads", { agent: "exec" });
      expect(threads.threads.find((t) => t.thread === thread)).toMatchObject({ thread });
      const read = await ws.call("inbox.thread", { thread });
      expect(read.messages.map((m) => [m.from, m.to_agent, m.body])).toEqual([[bot, "exec", "CI is green again."]]);

      // The user's own mailbox: nothing, since a bot can't address the user.
      const mine = await ws.call("inbox.list", {});
      expect(mine.messages.some((m) => m.body === "CI is green again.")).toBe(false);

      // The admin acks a real message on the exec's behalf (a human may ack any state).
      await expect(ws.call("inbox.ack", { id: msg?.id ?? -1 })).resolves.toMatchObject({ ok: true });
      ok = true;
    } finally {
      ws.close();
      await core.stop({ failed: !ok });
      await brain.close();
    }
  }, 120_000);
});
