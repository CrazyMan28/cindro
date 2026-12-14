/** S09 Inbox methods: shapes as a live jarvisd answers them (PLAN S09 build notes). */
import { beforeEach, describe, expect, it } from "vitest";
import { FakeCore, FakeLink } from "../../link/FakeLink";
import { methodMeta, methodNames } from "../registry";
import { proactiveItemsAct } from "./inbox";
import "./index";

/** A mutating call carries Core's idempotency key (a fresh request_id). */
const RID: unknown = expect.any(String);

describe("inbox methods", () => {
  let core: FakeCore;
  let link: FakeLink;
  beforeEach(async () => {
    core = new FakeCore();
    link = new FakeLink(core);
    await link.connect();
  });

  it("declares every method the Inbox calls", () => {
    expect(methodNames()).toEqual(
      expect.arrayContaining([
        "notify.list",
        "notify.ack",
        "proactive.items.list",
        "proactive.items.act",
        "review.list",
        "review.approve",
        "review.reject",
        "inbox.list",
        "inbox.thread",
        "inbox.send",
        "inbox.ack",
        "phone.calls.list",
        "inbox.threads",
      ]),
    );
  });

  it("notify.list fills what a row leaves out and rejects a row with no numeric id", async () => {
    core.handle("notify.list", () => ({ notifications: [{ id: 1, kind: "alert", state: "sent", title: "Build broke" }] }));
    const r = await link.call("notify.list", { limit: 50 });
    expect(r.notifications[0]).toEqual({ id: 1, agent: "", kind: "alert", urgency: "normal", title: "Build broke", body: "", state: "sent", created: 0, deliver_after: 0, sent_at: 0, payload: {} });
    core.handle("notify.list", () => ({ notifications: [{ id: "x" }] }));
    await expect(link.call("notify.list", {})).rejects.toThrow();
  });

  it("proactive.items.list fills what an item leaves out", async () => {
    core.handle("proactive.items.list", () => ({ items: [{ id: 7, source: "email", sender: "dana@x.com", subject: "Lunch?", state: "told" }] }));
    const r = await link.call("proactive.items.list", {});
    expect(r.items[0]).toMatchObject({ id: 7, source: "email", sender: "dana@x.com", subject: "Lunch?", summary: "", urgency: "", level: "", told_at: 0, payload: {} });
  });

  it("proactive.items.act sends the chip's action, refuses an unknown one, and is sent once (request_id)", async () => {
    core.handle("proactive.items.act", () => ({ ok: true }));
    await link.call("proactive.items.act", { id: 7, action: "not_important" });
    expect(core.seen("proactive.items.act")).toEqual([{ id: 7, action: "not_important", request_id: RID }]);
    expect(methodMeta("proactive.items.act")?.mutating).toBe(true);
    expect(() => proactiveItemsAct.params.parse({ id: 7, action: "explode" })).toThrow();
  });

  it("review.list fills a proposal's state and payload; review.approve can answer that it needs your OK", async () => {
    core.handle("review.list", () => ({ proposals: [{ id: 3, kind: "memory", by: "forge" }] }));
    const r = await link.call("review.list", {});
    expect(r.proposals[0]).toEqual({ id: 3, kind: "memory", by: "forge", session_id: "", payload: {}, state: "", created: 0 });
    core.handle("review.approve", () => ({ ok: true, state: "needs_approval", approval_id: "ap_9" }));
    await expect(link.call("review.approve", { id: 3 })).resolves.toMatchObject({ state: "needs_approval", approval_id: "ap_9" });
    for (const m of ["review.approve", "review.reject", "inbox.send"]) expect(methodMeta(m)?.mutating, m).toBe(true);
  });

  it("inbox.list fills the sender's name and conversation bot when Core leaves them out", async () => {
    core.handle("inbox.list", () => ({ messages: [{ id: 1, from: "forge", to_agent: "user", body: "CI is green", thread: "t1" }] }));
    const r = await link.call("inbox.list", {});
    expect(r.messages[0]).toMatchObject({ id: 1, from: "forge", thread: "t1", sender_name: "", conversation_bot_id: "", kind: "msg", state: "" });
  });

  it("inbox.threads lists a bot's threads with their counts", async () => {
    core.handle("inbox.threads", () => ({ threads: [{ thread: "t-1", last_id: 4 }] }));
    const r = await link.call("inbox.threads", { agent: "exec" });
    expect(r.threads[0]).toEqual({ thread: "t-1", last_id: 4, messages: 0, queued: 0 });
  });

  it("inbox.send needs a body and answers with the message id and thread", async () => {
    core.handle("inbox.send", () => ({ thread: "t1" }));
    const r = await link.call("inbox.send", { to: "forge", body: "Thanks", thread: "t1" });
    expect(r).toMatchObject({ id: 0, thread: "t1", wake: "" });
  });

  it("phone.calls.list reads Core's call rows: transcript lines are strings, the id is the call_id", async () => {
    core.handle("phone.calls.list", () => ({
      reachable: true,
      recent: [{ call_id: "c1", bot_id: "forge", bot_name: "Forge", peer: "101", peer_label: "Phone line", direction: "outbound", state: "ended", outcome: "completed", reason: "Book the dentist", started_at: 5, duration_s: 65, transcript: ["Bot: Hi, I'd like to book.", "Caller: Friday at 3?"] }],
    }));
    const r = await link.call("phone.calls.list", {});
    expect(r.recent[0]).toMatchObject({ call_id: "c1", peer_label: "Phone line", outcome: "completed", reason: "Book the dentist", transcript: ["Bot: Hi, I'd like to book.", "Caller: Friday at 3?"] });
    core.handle("phone.calls.list", () => ({ recent: [{ id: 42 }] }));
    expect((await link.call("phone.calls.list", {})).recent[0]?.call_id).toBe("42");
    core.handle("phone.calls.list", () => ({ bots: [], live: [] }));
    expect(await link.call("phone.calls.list", {})).toMatchObject({ reachable: false, recent: [] });
  });
});
