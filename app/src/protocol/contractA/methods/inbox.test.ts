/** S09 Inbox methods: shapes as a live jarvisd answers them (PLAN S09 build notes). */
import { beforeEach, describe, expect, it } from "vitest";
import { FakeCore, FakeLink } from "../../link/FakeLink";
import { methodNames } from "../registry";
import "./index";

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
      ]),
    );
  });

  it("notify.list reads numeric ids, kinds and states", async () => {
    core.handle("notify.list", () => ({
      notifications: [{ agent: "exec", body: "CI is red", created: 5, deliver_after: 5, id: 1, kind: "alert", payload: {}, sent_at: 5, state: "sent", title: "Build broke", urgency: "high" }],
    }));
    const r = await link.call("notify.list", { limit: 50 });
    expect(r.notifications[0]).toMatchObject({ id: 1, kind: "alert", state: "sent", urgency: "high" });
  });

  it("proactive.items.list fills what an item leaves out", async () => {
    core.handle("proactive.items.list", () => ({ items: [{ id: 7, source: "email", sender: "dana@x.com", subject: "Lunch?", state: "told" }] }));
    const r = await link.call("proactive.items.list", {});
    expect(r.items[0]).toMatchObject({ id: 7, source: "email", sender: "dana@x.com", subject: "Lunch?", summary: "", urgency: "" });
  });

  it("proactive.items.act sends the chip's action", async () => {
    core.handle("proactive.items.act", () => ({ ok: true }));
    await link.call("proactive.items.act", { id: 7, action: "not_important" });
    expect(core.seen("proactive.items.act")).toEqual([{ id: 7, action: "not_important" }]);
  });

  it("review.list reads proposals with their payload", async () => {
    core.handle("review.list", () => ({ proposals: [{ id: 3, kind: "memory", by: "forge", session_id: "s_forge", payload: { text: "Likes oat milk" }, state: "pending", created: 1 }] }));
    const r = await link.call("review.list", {});
    expect(r.proposals[0]).toMatchObject({ id: 3, kind: "memory", by: "forge" });
  });

  it("inbox.list gives what bots sent you, with the sender's name", async () => {
    core.handle("inbox.list", () => ({ messages: [{ id: 1, from: "forge", to_agent: "user", kind: "msg", body: "CI is green", state: "queued", thread: "t1", created: 2, sender_name: "Forge" }] }));
    const r = await link.call("inbox.list", {});
    expect(r.messages[0]).toMatchObject({ id: 1, from: "forge", thread: "t1", sender_name: "Forge" });
  });

  it("inbox.send needs a body and answers with the thread", async () => {
    core.handle("inbox.send", () => ({ id: 2, thread: "t1", wake: "normal" }));
    const r = await link.call("inbox.send", { to: "forge", body: "Thanks", thread: "t1" });
    expect(r.thread).toBe("t1");
  });

  it("phone.calls.list reads recents, empty with no phone server", async () => {
    core.handle("phone.calls.list", () => ({ bots: [], live: [], reachable: false, recent: [] }));
    const r = await link.call("phone.calls.list", {});
    expect(r).toMatchObject({ reachable: false, recent: [] });
  });
});
