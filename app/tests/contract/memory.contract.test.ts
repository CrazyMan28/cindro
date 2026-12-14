/**
 * P08 live: memory, skills, / commands and reviews against a real jarvisd through the app's own
 * schemas (WsLink.call parses every answer). A fresh Core has no memories of the bot's, the
 * built-in skills, no custom commands and no pending reviews. Set JARVISD.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../../src/protocol/contractA/methods";
import { WsLink } from "../../src/protocol/link/WsLink";
import { trackFailures } from "./harness/failures";
import { startJarvisd, type Jarvisd } from "./harness/jarvisd";

const failed = trackFailures();
let d: Jarvisd | undefined;
let admin: WsLink | undefined;

beforeAll(async () => {
  d = await startJarvisd({});
  admin = new WsLink({ url: d.url, token: d.adminToken });
  await admin.connect();
}, 90_000);

afterAll(async () => {
  admin?.close();
  await d?.stop({ failed: failed() });
});

const link = () => {
  if (!admin) throw new Error("jarvisd did not start (see beforeAll)");
  return admin;
};

describe("P08 methods against a live jarvisd", () => {
  it("a memory: add, list by owner, search, edit, earlier versions, pin, share, remove", async () => {
    const { id } = await link().call("memory.add", { text: "Ships builds on Fridays", owner: "exec" });
    expect(id).toBeTruthy();
    const list = await link().call("memory.list", { owner: "exec", limit: 200 });
    expect(list.memories.find((m) => m.id === id)).toMatchObject({ text: "Ships builds on Fridays", owner: "exec", pinned: false });
    const found = await link().call("memory.search", { q: "Fridays", limit: 50 });
    expect(found.memories.some((m) => m.id === id)).toBe(true);
    await link().call("memory.edit", { id, text: "Ships builds on Thursdays" });
    const rev = await link().call("memory.revisions", { id });
    expect(rev.revisions).toEqual([expect.objectContaining({ text: "Ships builds on Fridays", kind: "edit" })]);
    await link().call("memory.pin", { id, pinned: true });
    await link().call("memory.share", { id, shared: false });
    const after = await link().call("memory.list", { owner: "exec", limit: 200 });
    expect(after.memories.find((m) => m.id === id)).toMatchObject({ pinned: true, shared: false });
    const sup = await link().call("memory.supersede", { id, text: "Ships builds on Mondays" });
    expect(sup.superseded).toBe(id);
    await link().call("memory.remove", { id: sup.id });
    const gone = await link().call("memory.list", { owner: "exec", limit: 200 });
    expect(gone.memories.some((m) => m.id === sup.id)).toBe(false);
  });

  it("refusals come as codes the app words itself", async () => {
    await expect(link().call("memory.add", { text: "x".repeat(2001), owner: "exec" })).rejects.toMatchObject({ code: "memory_too_large" });
    await expect(link().call("memory.remove", { id: "mem_nope" })).rejects.toMatchObject({ code: "not_removed" });
  });

  it("the life profile, memory settings and the export parse", async () => {
    await link().call("memory.life.set", { text: "Likes oat milk", kind: "preference" });
    const life = await link().call("memory.life", {});
    expect(life.life.preference?.some((m) => m.text === "Likes oat milk")).toBe(true);
    const s = await link().call("memory.settings.get", {});
    expect(typeof s.retention_days).toBe("number");
    expect(Array.isArray(s.never_store)).toBe(true);
    const ex = await link().call("memory.export", {});
    expect(ex.version).toBe(2);
    expect(ex.memories.length).toBeGreaterThan(0);
  });

  it("a chat's memory parts parse: usage, budget, compactions, timeline", async () => {
    const st = await link().call("bots.standing", { id: "exec" });
    const session = st.session_id;
    expect(Array.isArray((await link().call("memory.usage", { session })).usage)).toBe(true);
    const b = await link().call("context.budget", { session });
    expect(typeof b.percent).toBe("number");
    await expect(link().call("memory.compactions", { session })).resolves.toMatchObject({ compactions: [] });
    expect(Array.isArray((await link().call("memory.timeline", { session })).episodes)).toBe(true);
  });

  it("skills: list without paths, get, create, pin, archived, remove", async () => {
    const list = await link().call("skills.list", {});
    expect(list.skills.length).toBeGreaterThan(0);
    expect(JSON.stringify(list)).not.toContain("SKILL.md");
    await link().call("skills.create", { name: "p08-check", group: "self", description: "A check", tags: [], body: "# Check\n\n- one" });
    const got = await link().call("skills.get", { name: "p08-check" });
    expect(got.body).toContain("# Check");
    expect(got.frontmatter.description).toBe("A check");
    await link().call("skills.pin", { name: "p08-check", pinned: true });
    const pinned = await link().call("skills.list", {});
    expect(pinned.skills.find((k) => k.name === "p08-check")).toMatchObject({ pinned: true, use_count: 0 });
    expect(Array.isArray((await link().call("skills.list_archived", {})).skills)).toBe(true);
    await link().call("skills.remove", { name: "p08-check" });
    await expect(link().call("skills.get", { name: "p08-check" })).rejects.toMatchObject({ code: "no_skill" });
  });

  it("/ commands: create, list (no body), refuse a taken name, remove; reviews list", async () => {
    await link().call("command.create", { name: "p08 check", description: "A check", action_kind: "prompt", body: "Say hi to {{ARGS}}" });
    const list = await link().call("command.list", {});
    expect(list.commands.find((c) => c.name === "p08-check")).toMatchObject({ description: "A check" });
    await expect(link().call("command.create", { name: "p08 check", description: "again", action_kind: "prompt", body: "x" })).rejects.toMatchObject({ code: "invalid_command" });
    await link().call("command.remove", { name: "p08-check" });
    await expect(link().call("review.list", {})).resolves.toMatchObject({ proposals: [] });
  });
});
