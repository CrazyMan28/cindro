/**
 * S10 the Ask fan-out (PLAN S10 build notes): local sources filtered in memory, remote hits
 * merged in, groups in a fixed order, one pick per row, and an honest coverage line.
 */
import { describe, expect, it } from "vitest";
import { buildGroups, coverageLine, GROUP_ORDER, type Sources } from "./searchFanout";

const SRC: Sources = {
  bots: [
    { id: "exec", name: "Cindro" },
    { id: "forge", name: "Forge" },
    { id: "zed", name: "Zed" },
  ],
  sessions: [
    { id: "s_exec", title: "Cindro", standing_bot_id: "exec" },
    { id: "s_zebra", title: "Zebra launch", standing_bot_id: "forge" },
    { id: "s_loose", title: "Zebra sketch", standing_bot_id: "" },
  ],
  skills: [
    { name: "video", description: "Summarise a video" },
    { name: "planning", description: "Plan mode methodology" },
  ],
  tasks: [{ id: "t1", title: "Tidy the zebra repo", owner_agent: "forge" }],
  notes: [
    { id: "n1", title: "Zebra notes", body: "stripes" },
    { id: "n2", title: "Groceries", body: "milk and zebra cakes" },
  ],
  commands: [
    { name: "new", kind: "session", description: "start a fresh chat session" },
    { name: "home", kind: "navigate", target: "home", description: "jump to Home" },
    { name: "settings", kind: "navigate", target: "settings", description: "jump to Settings" },
    { name: "canvas", kind: "navigate", target: "canvas", description: "jump to Canvas" },
    { name: "clear", kind: "session", alias_of: "new", description: "start a fresh chat session" },
  ],
  pages: [{ id: "p1", title: "Zebra board" }],
};

const titles = (q: string, key: string, remote = {}) => buildGroups(q, SRC, remote).find((g) => g.key === key)?.hits.map((h) => h.title) ?? [];

describe("buildGroups (S10)", () => {
  it("shows nothing for an empty or blank query", () => {
    expect(buildGroups("", SRC, {})).toEqual([]);
    expect(buildGroups("   ", SRC, {})).toEqual([]);
  });

  it("matches without caring about case, and keeps the groups in one order", () => {
    const groups = buildGroups("ZEB", SRC, {});
    const keys = groups.map((g) => g.key);
    expect(keys).toEqual(GROUP_ORDER.filter((k) => keys.includes(k)));
    expect(GROUP_ORDER).toEqual(["chats", "bots", "memories", "skills", "tasks", "notes", "pages", "commands", "settings"]);
    expect(titles("zeb", "chats")).toEqual(["Zebra launch", "Zebra sketch"]);
  });

  it("finds bots by name and opens their space", () => {
    const hit = buildGroups("forg", SRC, {}).find((g) => g.key === "bots")?.hits[0];
    expect(hit).toMatchObject({ title: "Forge", pick: { kind: "bot", botId: "forge" } });
  });

  it("opens a chat under its standing bot, else under Cindro", () => {
    const chats = buildGroups("zebra", SRC, {}).find((g) => g.key === "chats")?.hits ?? [];
    expect(chats[0]?.pick).toEqual({ kind: "chat", botId: "forge", sessionId: "s_zebra" });
    expect(chats[1]?.pick).toEqual({ kind: "chat", botId: "exec", sessionId: "s_loose" });
  });

  it("merges session.search hits into Chats once per chat, with the matching words", () => {
    const hits = [
      { session_id: "s_exec", session_title: "Cindro", seq: 0, ev: { kind: "message", role: "user", text: "Remember the zebra plan" } },
      { session_id: "s_exec", session_title: "Cindro", seq: 3, ev: { kind: "message", role: "assistant", text: "Sure, the zebra plan is noted." } },
      { session_id: "s_zebra", session_title: "Zebra launch", seq: 1, ev: { kind: "message", role: "user", text: "zebra go" } },
    ];
    const chats = buildGroups("zebra", SRC, { hits }).find((g) => g.key === "chats")?.hits ?? [];
    expect(chats.map((h) => h.title)).toEqual(["Zebra launch", "Zebra sketch", "Cindro"]);
    expect(chats[2]).toMatchObject({ detail: "Remember the zebra plan", pick: { kind: "chat", botId: "exec", sessionId: "s_exec" } });
  });

  it("puts memories in their own group and opens the owner's panel (shared ones: Cindro's)", () => {
    const memories = [
      { id: "m1", text: "The zebra plan is due Friday", owner: "" },
      { id: "m2", text: "Forge likes zebra builds", owner: "forge" },
    ];
    const hits = buildGroups("zebra", SRC, { memories }).find((g) => g.key === "memories")?.hits ?? [];
    expect(hits.map((h) => h.pick)).toEqual([
      { kind: "panel", botId: "exec" },
      { kind: "panel", botId: "forge" },
    ]);
    expect(hits[0]?.title).toBe("The zebra plan is due Friday");
  });

  it("finds skills and session commands, which go into Cindro's composer as /words", () => {
    expect(buildGroups("vid", SRC, {}).find((g) => g.key === "skills")?.hits[0]?.pick).toEqual({ kind: "draft", text: "/video " });
    const cmd = buildGroups("fresh", SRC, {}).find((g) => g.key === "commands")?.hits ?? [];
    expect(cmd.map((h) => h.title)).toEqual(["/new"]);
    expect(cmd[0]?.pick).toEqual({ kind: "draft", text: "/new " });
  });

  it("sends known navigate commands to their place and others to the composer", () => {
    const pickOf = (q: string) => buildGroups(q, SRC, {}).find((g) => g.key === "commands")?.hits[0]?.pick;
    expect(pickOf("jump to home")).toEqual({ kind: "place", to: "/home" });
    expect(pickOf("jump to settings")).toEqual({ kind: "sheet", tile: "you" });
    expect(pickOf("canvas")).toEqual({ kind: "draft", text: "/canvas " });
  });

  it("finds tasks and notes by title or body and opens the bot's panel", () => {
    expect(buildGroups("tidy", SRC, {}).find((g) => g.key === "tasks")?.hits[0]?.pick).toEqual({ kind: "panel", botId: "forge" });
    const notes = buildGroups("zebra", SRC, {}).find((g) => g.key === "notes")?.hits ?? [];
    expect(notes.map((h) => h.title)).toEqual(["Zebra notes", "Groceries"]);
    expect(notes[1]?.pick).toEqual({ kind: "panel", botId: "exec" });
  });

  it("lists the app's places and Core's custom pages", () => {
    const pages = (q: string) => buildGroups(q, SRC, {}).find((g) => g.key === "pages")?.hits ?? [];
    expect(pages("updat").map((h) => h.pick)).toEqual([{ kind: "place", to: "/inbox/$segment", segment: "updates" }]);
    expect(pages("inbox")[0]?.pick).toEqual({ kind: "place", to: "/inbox/$segment", segment: "needs-you" });
    expect(pages("zebra board")[0]).toMatchObject({ title: "Zebra board", pick: { kind: "draft", text: "Show me the Zebra board page" } });
  });

  it("finds the Cindro sheet's tiles by what they hold", () => {
    const hit = buildGroups("theme", SRC, {}).find((g) => g.key === "settings")?.hits[0];
    expect(hit).toMatchObject({ title: "You", pick: { kind: "sheet", tile: "you" } });
    expect(buildGroups("vault", SRC, {}).find((g) => g.key === "settings")?.hits[0]?.pick).toEqual({ kind: "sheet", tile: "safety" });
  });

  // S12 review (plan M8): the sheet's rows, after its tiles, with the row to focus.
  it("finds the Cindro sheet's rows too, and hides host-only rows on a phone", () => {
    const settings = (q: string, role?: "admin" | "phone") => buildGroups(q, role ? { ...SRC, role } : SRC, {}).find((g) => g.key === "settings")?.hits ?? [];
    expect(settings("voice").find((h) => h.title === "Voice")).toMatchObject({ detail: "You", pick: { kind: "sheet", tile: "you", row: "voice" } });
    expect(settings("browser extension").map((h) => h.title)).toContain("Browser extension");
    expect(settings("browser extension", "phone").map((h) => h.title)).not.toContain("Browser extension");
  });

  it("ranks a match at a word's start first and keeps five rows a group", () => {
    const many: Sources = { ...SRC, notes: Array.from({ length: 8 }, (_, i) => ({ id: `n${String(i)}`, title: i === 7 ? "Pear tart" : `Spear ${String(i)}` })) };
    const notes = buildGroups("pear", many, {}).find((g) => g.key === "notes")?.hits ?? [];
    expect(notes).toHaveLength(5);
    expect(notes[0]?.title).toBe("Pear tart");
  });

  it("gives every row a unique id", () => {
    const ids = buildGroups("e", SRC, {}).flatMap((g) => g.hits.map((h) => h.id));
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("coverageLine (S10)", () => {
  it("says honestly what is and isn't searched", () => {
    expect(coverageLine([])).toBe("Searching chats, memories, skills, tasks and notes. Not searched yet: inbox and files.");
  });

  it("says which source Core couldn't search", () => {
    expect(coverageLine(["memories"])).toBe("Searching chats, skills, tasks and notes. Couldn't search memories. Not searched yet: inbox and files.");
    expect(coverageLine(["chats", "memories"])).toBe("Searching skills, tasks and notes. Couldn't search chats or memories. Not searched yet: inbox and files.");
  });
});
