/**
 * S10 live: the Ask dialog's sources against a real jarvisd, through the app's own schemas
 * (WsLink.call parses every answer). Set JARVISD.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../../src/protocol/contractA/methods";
import { WsLink } from "../../src/protocol/link/WsLink";
import { startJarvisd, type Jarvisd } from "./harness/jarvisd";
import { trackFailures } from "./harness/failures";
import { startMockBrain, type MockBrain } from "./harness/mockBrain";
import { apiChat, untilCalled } from "./harness/session";

const failed = trackFailures();
let d: Jarvisd | undefined;
let brain: MockBrain | undefined;
let admin: WsLink | undefined;
let sid = "";

beforeAll(async () => {
  brain = await startMockBrain([{ say: "Sure, the zebra plan is noted." }]);
  d = await startJarvisd({ mockBrain: brain });
  admin = new WsLink({ url: d.url, token: d.adminToken });
  await admin.connect();
  sid = await apiChat(admin);
  await admin.callRaw("session.send", { session_id: sid, text: "Remember the zebra plan for Friday" });
  await admin.callRaw("memory.add", { text: "The zebra plan is due Friday" });
  await admin.call("notes.put", { title: "Zebra notes", body: "stripes" });
}, 90_000);

afterAll(async () => {
  admin?.close();
  await d?.stop({ failed: failed() });
  await brain?.close();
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

describe("S10 sources against a live jarvisd", () => {
  it("session.search finds the chat by a word's start, with its title and the words", async () => {
    const r = await untilCalled(() => link().call("session.search", { q: "zeb", limit: 5 }), (x) => x.hits.length > 0, 10_000);
    const hit = r.hits.find((h) => h.session_id === sid);
    expect(hit?.session_title.length).toBeGreaterThan(0);
    expect(hit?.ev.text).toMatch(/zebra/i);
  });

  it("session.search needs a query", async () => {
    expect(await codeOf(link().call("session.search", { q: "" }))).toBe("bad_request");
  });

  it("memory.search finds the memory", async () => {
    const r = await link().call("memory.search", { q: "zebra", limit: 5 });
    expect(r.memories.some((m) => m.text === "The zebra plan is due Friday")).toBe(true);
  });

  it("session.list names Cindro's chat as its standing chat", async () => {
    const r = await link().call("session.list", {});
    expect(r.sessions.find((s) => s.id === sid)?.standing_bot_id).toBe("exec");
  });

  it("the local sources parse: skills, tasks, notes, manifest commands and pages", async () => {
    expect((await link().call("skills.list", {})).skills.length).toBeGreaterThan(0);
    expect(Array.isArray((await link().call("task.list", {})).tasks)).toBe(true);
    expect((await link().call("notes.list", {})).notes.some((n) => n.title === "Zebra notes")).toBe(true);
    const m = await link().call("ui.manifest.get", {});
    expect(m.commands.some((c) => c.kind === "navigate" && c.target === "home")).toBe(true);
    expect(Array.isArray(m.pages)).toBe(true);
  });

  it("ui.manifest.get's built-in pages are not custom: a fresh jarvisd has none for Ask to list", async () => {
    const m = await link().call("ui.manifest.get", {});
    expect(m.pages.length).toBeGreaterThan(0);
    expect(m.pages.filter((p) => p.source === "custom")).toEqual([]);
  });

  it("a page added with tui.layout.add comes back marked custom", async () => {
    await link().callRaw("tui.layout.add", { id: "zebraboard", title: "Zebra board", kind: "table", config: {} });
    const m = await link().call("ui.manifest.get", {});
    expect(m.pages.find((p) => p.id === "zebraboard")).toMatchObject({ title: "Zebra board", source: "custom" });
    expect(m.pages.find((p) => p.id === "home")?.source).toBe("");
  });

  it("session.list says which chats are Core's own: a subagent has its parent", async () => {
    const r = await link().call("session.list", {});
    const mine = r.sessions.find((s) => s.id === sid);
    expect(mine).toMatchObject({ parent_session_id: "", agent: "" });
    expect(mine?.updated).toBeGreaterThan(0);
  });
});
