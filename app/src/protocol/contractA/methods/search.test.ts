/** S10 Ask methods: shapes as a live jarvisd answers them (PLAN S10 build notes). */
import { beforeEach, describe, expect, it } from "vitest";
import { FakeCore, FakeLink } from "../../link/FakeLink";
import { methodNames } from "../registry";
import "./index";

describe("ask search methods", () => {
  let core: FakeCore;
  let link: FakeLink;
  beforeEach(async () => {
    core = new FakeCore();
    link = new FakeLink(core);
    await link.connect();
  });

  it("declares every method the Ask dialog calls", () => {
    expect(methodNames()).toEqual(
      expect.arrayContaining(["session.search", "memory.search", "session.list", "skills.list", "task.list", "notes.list", "ui.manifest.get"]),
    );
  });

  it("session.search gives hits with their chat, the matching event and a score", async () => {
    core.handle("session.search", () => ({
      hits: [
        {
          session_id: "s_exec",
          session_title: "Cindro",
          seq: 0,
          ts: 1,
          score: 0.5,
          ev: { kind: "message", role: "user", text: "Remember the zebra plan" },
          context: [{ seq: 1, ts: 2, ev: { kind: "turn_started" } }],
        },
      ],
    }));
    const r = await link.call("session.search", { q: "zebra", limit: 5 });
    expect(core.seen("session.search")[0]).toEqual({ q: "zebra", limit: 5 });
    expect(r.hits[0]).toMatchObject({ session_id: "s_exec", session_title: "Cindro", seq: 0 });
    expect(r.hits[0]?.ev.text).toBe("Remember the zebra plan");
    expect(r.hits[0]?.ev.role).toBe("user");
    // A hit with no event at all still has words to show (none), not a crash.
    core.handle("session.search", () => ({ hits: [{ session_id: "s2" }] }));
    expect((await link.call("session.search", { q: "zebra" })).hits[0]).toMatchObject({ session_title: "", seq: 0, ev: { kind: "", text: "" } });
  });

  it("session.search tolerates an old Core: no title, no text, no hits", async () => {
    core.handle("session.search", () => ({ hits: [{ session_id: "s1", seq: 2, ev: { kind: "final" } }] }));
    const r = await link.call("session.search", { q: "x" });
    expect(r.hits[0]?.session_title).toBe("");
    expect(r.hits[0]?.ev.text).toBe("");
    core.handle("session.search", () => ({}));
    expect((await link.call("session.search", { q: "x" })).hits).toEqual([]);
  });

  it("memory.search gives memories with their owner", async () => {
    core.handle("memory.search", () => ({ memories: [{ id: "m1", text: "The zebra plan is due Friday", kind: "fact", owner: "", pinned: false, score: 0.9 }] }));
    const r = await link.call("memory.search", { q: "zebra", limit: 5 });
    expect(r.memories[0]).toMatchObject({ id: "m1", text: "The zebra plan is due Friday", owner: "" });
    // A memory with no owner is shared: Cindro's.
    core.handle("memory.search", () => ({ memories: [{ id: "m2" }] }));
    expect((await link.call("memory.search", { q: "zebra" })).memories[0]).toEqual({ id: "m2", text: "", owner: "" });
  });

  it("session.list gives chats with their standing bot, parent, agent and last change", async () => {
    core.handle("session.list", () => ({
      sessions: [
        { id: "s_exec", title: "Cindro", standing_bot_id: "exec", state: "idle", parent_session_id: "", agent: "", updated: 1765700000 },
        { id: "s2", title: "Spare" },
      ],
    }));
    const r = await link.call("session.list", {});
    expect(r.sessions[0]).toMatchObject({ standing_bot_id: "exec", parent_session_id: "", agent: "", updated: 1765700000 });
    expect(r.sessions[1]).toMatchObject({ standing_bot_id: "", parent_session_id: "", agent: "", updated: 0 });
  });

  it("ui.manifest.get also lists pages, marking the custom ones", async () => {
    core.handle("ui.manifest.get", () => ({
      commands: [],
      pages: [
        { id: "home", title: "Home", section: "workspace" },
        { id: "p1", title: "Build log", kind: "log", config: {}, order: 0, source: "custom", section: "custom" },
      ],
    }));
    const r = await link.call("ui.manifest.get", {});
    expect(r.pages[0]).toEqual({ id: "home", title: "Home", section: "workspace", source: "" });
    expect(r.pages[1]).toMatchObject({ id: "p1", title: "Build log", source: "custom" });
    core.handle("ui.manifest.get", () => ({ commands: [] }));
    expect((await link.call("ui.manifest.get", {})).pages).toEqual([]);
  });
});
