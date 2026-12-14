/** S08 bot panel methods: shapes as a live jarvisd answers them (PLAN S08 build notes). */
import { beforeEach, describe, expect, it } from "vitest";
import { FakeCore, FakeLink } from "../../link/FakeLink";
import { methodMeta, methodNames } from "../registry";
import "./index";

describe("bot panel methods", () => {
  let core: FakeCore;
  let link: FakeLink;
  beforeEach(async () => {
    core = new FakeCore();
    link = new FakeLink(core);
    await link.connect();
  });

  it("declares every method the panel calls", () => {
    expect(methodNames()).toEqual(
      expect.arrayContaining([
        "bots.panel",
        "bots.suggestion.hide",
        "notes.list",
        "notes.put",
        "notes.remove",
        "workspace.list",
        "workspace.manifest",
        "workspace.read",
        "workspace.write",
        "workspace.mobile.roots",
        "workspace.mobile.entries",
        "workspace.mobile.read",
        "workspace.mobile.upload",
        "action.list",
        "action.cancel",
        "task.create",
        "task.list",
        "task.cancel",
        "ledger.list",
        "memory.list",
      ]),
    );
  });

  it("bots.panel reads Core's whole panel, with defaults for what an old Core leaves out", async () => {
    core.handle("bots.panel", (p) => ({
      bot: { id: p.id, name: "Forge", identity: { personality: "Fixes builds" } },
      standing_session_id: "",
      activity: { label: "Idle" },
      computer: { state: "awake", session_id: "s1" },
      suggestions: [{ id: "a1", kind: "approval", text: "Push to main?" }],
      voice_brain: { provider: "codex", model: "gpt-5.5", voice: "" },
    }));
    const r = await link.call("bots.panel", { id: "forge" });
    expect(r.computer.state).toBe("awake");
    expect(r.suggestions[0]).toMatchObject({ id: "a1", kind: "approval" });
    expect(r.voice_brain.model).toBe("gpt-5.5");
    expect(r.tasks).toEqual([]);
    expect(r.library.skills).toEqual([]);
  });

  it("notes.list gives the notes and how full they are", async () => {
    core.handle("notes.list", () => ({ notes: [{ id: "n1", title: "Groceries", body: "milk", updated: 1, updated_by: "user" }], size: 13, max: 16000, version: "v" }));
    const r = await link.call("notes.list", {});
    expect(r.notes[0]?.title).toBe("Groceries");
    expect(r.max).toBe(16000);
  });

  it("notes.put sends the id only when editing", async () => {
    core.handle("notes.put", () => ({ id: "n2" }));
    await link.call("notes.put", { title: "New", body: "" });
    await link.call("notes.put", { id: "n2", title: "New", body: "more" });
    expect(core.seen("notes.put")).toEqual([
      { title: "New", body: "", request_id: expect.any(String) as string },
      { id: "n2", title: "New", body: "more", request_id: expect.any(String) as string },
    ]);
  });

  it("every change carries a request_id, so a retry after a drop is applied once (FEATURES X4)", () => {
    for (const m of ["bots.suggestion.hide", "notes.put", "notes.remove", "action.cancel", "task.create", "task.cancel", "workspace.write"]) {
      expect(methodMeta(m)?.mutating, m).toBe(true);
    }
    // Core answers a mobile upload by name and refuses a clash, so a retry cannot write twice.
    expect(methodMeta("workspace.mobile.upload")?.mutating).toBeFalsy();
  });

  it("file reads and writes have no deadline: a big file can take longer than a call", () => {
    for (const m of ["workspace.read", "workspace.write", "workspace.mobile.read", "workspace.mobile.upload"]) {
      expect(methodMeta(m)?.timeoutMs, m).toBeNull();
    }
  });

  it("task.create takes an idempotency_key, so a retried give is one task", async () => {
    core.handle("task.create", () => ({ id: "t1", task: { id: "t1" } }));
    await link.call("task.create", { title: "x", prompt: "x", owner_agent: "forge", idempotency_key: "k1" });
    expect(core.seen("task.create")[0]).toMatchObject({ idempotency_key: "k1" });
  });

  it("workspace.manifest says how a synced tree travels", async () => {
    core.handle("workspace.manifest", () => ({ root: "/x", files: [], truncated: false, transport: "syncthing" }));
    const r = await link.call("workspace.manifest", { bot: "forge" });
    expect(r.transport).toBe("syncthing");
    expect(r.skipped).toEqual([]);
  });

  it("workspace.manifest is the whole tree, flat", async () => {
    core.handle("workspace.manifest", () => ({ root: "/x", files: [{ path: "notes/a.txt", size: 3, mtime: 1, sha256: "abc" }], truncated: false, skipped: [] }));
    const r = await link.call("workspace.manifest", { bot: "forge" });
    expect(r.files[0]?.path).toBe("notes/a.txt");
  });

  it("workspace.mobile.entries pages with next", async () => {
    core.handle("workspace.mobile.entries", () => ({ entries: [{ name: "a", directory: true, size: 0 }], next: "a" }));
    const r = await link.call("workspace.mobile.entries", { root_id: "r", directory: "", after: "" });
    expect(r.next).toBe("a");
    expect(r.entries[0]?.directory).toBe(true);
  });

  it("action.list gives the public rows", async () => {
    core.handle("action.list", () => ({ actions: [{ action_id: "a1", status: "executing", tool: "shell", can_cancel: true, error: "" }], metrics: {} }));
    const r = await link.call("action.list", { session_id: "s1" });
    expect(r.actions[0]).toMatchObject({ action_id: "a1", can_cancel: true });
  });

  it("task.create queues a task for a bot, now or later", async () => {
    core.handle("task.create", (p) => ({ id: "w1", existed: false, task: { id: "w1", title: p.title, status: "pending" } }));
    const r = await link.call("task.create", { title: "Tidy", prompt: "Tidy", owner_agent: "forge", spec: { not_before: 5 } });
    expect(r.task.status).toBe("pending");
  });

  it("task.list reads the tasks with their owner", async () => {
    core.handle("task.list", () => ({ tasks: [{ id: "w1", title: "Tidy", status: "pending", owner_agent: "forge", session_id: "", spec: {} }] }));
    expect((await link.call("task.list", {})).tasks[0]?.owner_agent).toBe("forge");
  });
});
