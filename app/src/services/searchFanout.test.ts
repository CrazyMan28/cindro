/**
 * S10 the Ask fan-out (PLAN S10 build notes): local sources filtered in memory, remote hits
 * merged in, groups in a fixed order, one pick per row, and an honest coverage line.
 */
import { describe, expect, it } from "vitest";
import { buildGroups, coverageLine, GROUP_ORDER, snippet, splitMatch, type Sources } from "./searchFanout";

const SRC: Sources = {
  bots: [
    { id: "exec", name: "Cindro", sessionId: "s_exec" },
    { id: "forge", name: "Forge", sessionId: "s_forge" },
    { id: "zed", name: "Zed" },
  ],
  sessions: [
    { id: "s_exec", title: "Cindro", standing_bot_id: "exec", updated: 30 },
    { id: "s_zebra", title: "Zebra launch", standing_bot_id: "forge", updated: 50 },
    { id: "s_loose", title: "Zebra sketch", standing_bot_id: "", updated: 10 },
    // Core's own sessions: a task run, a subagent and a job worker are not chats you had.
    { id: "s_task", title: "Task: Tidy the zebra repo", standing_bot_id: "", updated: 90 },
    { id: "s_child", title: "Zebra research", standing_bot_id: "", parent_session_id: "s_exec", agent: "researcher", updated: 80 },
    { id: "s_worker", title: "Zebra worker", standing_bot_id: "w1", updated: 70 },
  ],
  skills: [
    { name: "video", description: "Summarise a video" },
    { name: "planning", description: "Plan mode methodology" },
  ],
  tasks: [
    { id: "t1", title: "Tidy the zebra repo", owner_agent: "forge", session_id: "s_task" },
    { id: "t2", title: "Zebra stand-up", owner_agent: "", session_id: "s_forge" },
  ],
  notes: [
    { id: "n1", title: "Zebra notes", body: "stripes" },
    { id: "n2", title: "Groceries", body: "milk and zebra cakes" },
  ],
  // As a live jarvisd sends them (PLAN S10 probe): every kind, most of which this app doesn't run.
  manifest: [
    { name: "new", kind: "session", description: "start a fresh chat session" },
    { name: "clear", kind: "session", alias_of: "new", description: "start a fresh chat session" },
    { name: "stop", kind: "session", description: "stop the current turn" },
    { name: "goal", kind: "session", description: "set the session goal" },
    { name: "y", kind: "session", description: "approve" },
    { name: "n", kind: "session", description: "deny" },
    { name: "home", kind: "navigate", target: "home", description: "jump to Home" },
    { name: "chat", kind: "navigate", target: "chat", description: "jump to Chat" },
    { name: "settings", kind: "navigate", target: "settings", description: "jump to Settings" },
    { name: "canvas", kind: "navigate", target: "canvas", description: "jump to Canvas" },
    { name: "memory", kind: "page", target: "memory", description: "open the Memory page" },
    { name: "model", kind: "picker", target: "model", description: "pick a model" },
    { name: "pair", kind: "verb", description: "pair a phone" },
    { name: "tui", kind: "send_chat", description: "talk to the terminal" },
    { name: "help", kind: "help", description: "list commands" },
  ],
  commands: [{ name: "standup", description: "Write the zebra stand-up" }],
  // The 21 built-in pages come without `source`; only `tui.layout` pages are "custom".
  pages: [
    { id: "home", title: "Home" },
    { id: "mcp", title: "MCP" },
    { id: "memory", title: "Memory" },
    { id: "p1", title: "Zebra board", source: "custom" },
  ],
};

const group = (q: string, key: string, remote = {}, src: Sources = SRC) => buildGroups(q, src, remote).find((g) => g.key === key)?.hits ?? [];
const titles = (q: string, key: string, remote = {}) => group(q, key, remote).map((h) => h.title);

describe("buildGroups (S10)", () => {
  it("shows nothing searched for a blank query: recent chats and the places to go", () => {
    expect(buildGroups("   ", SRC, {}).map((g) => g.key)).toEqual(["recent", "goTo"]);
    expect(titles("", "recent")).toEqual(["Zebra launch", "Cindro", "Zebra sketch"]);
    expect(titles("", "goTo")).toEqual(["Home", "Team", "Inbox"]);
  });

  it("matches without caring about case, and keeps the groups in one order", () => {
    const groups = buildGroups("ZEB", SRC, {});
    const keys = groups.map((g) => g.key);
    expect(keys).toEqual(GROUP_ORDER.filter((k) => keys.includes(k)));
    expect(GROUP_ORDER).toEqual(["chats", "bots", "memories", "skills", "tasks", "notes", "pages", "commands", "settings"]);
    expect(titles("zeb", "chats")).toEqual(["Zebra launch", "Zebra sketch"]);
  });

  it("finds bots by name and opens their space, with their face", () => {
    const hit = group("forg", "bots")[0];
    expect(hit).toMatchObject({ title: "Forge", kind: "bot", botId: "forge", pick: { kind: "bot", botId: "forge" } });
  });

  it("opens a chat under its standing bot, else under Cindro", () => {
    const chats = group("zebra", "chats");
    expect(chats[0]?.pick).toEqual({ kind: "chat", botId: "forge", sessionId: "s_zebra" });
    expect(chats[1]?.pick).toEqual({ kind: "chat", botId: "exec", sessionId: "s_loose" });
    expect(chats.every((h) => h.kind === "chat")).toBe(true);
  });

  it("leaves out task runs, subagents and job workers, from the list and from Core's hits", () => {
    const hits = [
      { session_id: "s_task", session_title: "Task: Tidy the zebra repo", seq: 0, ev: { role: "user", text: "Tidy the zebra repo Record progress with task_checkpoint" } },
      { session_id: "s_old_task", session_title: "Task: Old zebra job", seq: 0, ev: { role: "user", text: "zebra" } },
      { session_id: "s_child", session_title: "Zebra research", seq: 0, ev: { role: "user", text: "zebra" } },
      { session_id: "s_worker", session_title: "Zebra worker", seq: 0, ev: { role: "user", text: "zebra" } },
    ];
    expect(titles("zebra", "chats", { hits })).toEqual(["Zebra launch", "Zebra sketch"]);
    expect(titles("", "recent")).not.toContain("Task: Tidy the zebra repo");
  });

  it("merges session.search hits into Chats once per chat, with a snippet of what was said", () => {
    const hits = [
      { session_id: "s_exec", session_title: "Cindro", seq: 0, ev: { kind: "message", role: "user", text: "Remember the zebra plan" } },
      { session_id: "s_exec", session_title: "Cindro", seq: 3, ev: { kind: "message", role: "assistant", text: "Sure, the zebra plan is noted." } },
      { session_id: "s_zebra", session_title: "Zebra launch", seq: 1, ev: { kind: "message", role: "user", text: "zebra go" } },
    ];
    const chats = group("zebra", "chats", { hits });
    expect(chats.map((h) => h.title)).toEqual(["Zebra launch", "Zebra sketch", "Cindro"]);
    expect(chats[2]).toMatchObject({ detail: "Remember the zebra plan", pick: { kind: "chat", botId: "exec", sessionId: "s_exec" } });
  });

  it("takes the words only from what you and the bot said, never a tool's output", () => {
    const hits = [
      { session_id: "s_exec", session_title: "Cindro", seq: 0, ev: { kind: "tool_result", role: "tool", text: "zebra.json written" } },
      { session_id: "s_exec", session_title: "Cindro", seq: 1, ev: { kind: "message", role: "assistant", text: "The zebra file is ready" } },
    ];
    expect(group("zebra", "chats", { hits }).find((h) => h.title === "Cindro")?.detail).toBe("The zebra file is ready");
  });

  it("opens a hit in a bot's chat under that bot, from the bot list, when session.list is out of date", () => {
    const hits = [{ session_id: "s_forge", session_title: "Forge", seq: 0, ev: { role: "user", text: "zebra" } }];
    expect(group("zebra", "chats", { hits }).find((h) => h.title === "Forge")?.pick).toEqual({ kind: "chat", botId: "forge", sessionId: "s_forge" });
  });

  it("puts memories in their own group and opens the owner's Library (shared ones: Cindro's)", () => {
    const memories = [
      { id: "m1", text: "The zebra plan is due Friday", owner: "" },
      { id: "m2", text: "Forge likes zebra builds", owner: "forge" },
    ];
    const hits = group("zebra", "memories", { memories });
    expect(hits.map((h) => h.pick)).toEqual([
      { kind: "panel", botId: "exec", tab: "library" },
      { kind: "panel", botId: "forge", tab: "library" },
    ]);
    expect(hits[0]).toMatchObject({ title: "The zebra plan is due Friday", kind: "memory" });
  });

  it("finds skills, which go into Cindro's composer as /words", () => {
    expect(group("vid", "skills")[0]).toMatchObject({ kind: "skill", pick: { kind: "draft", text: "/video " } });
  });

  it("lists only the commands this app runs, as the / menu does (S05)", () => {
    const names = (q: string) => group(q, "commands").map((h) => h.title);
    expect(names("stop")).toEqual(["/stop"]);
    expect(group("goal", "commands")[0]?.pick).toEqual({ kind: "draft", text: "/goal " });
    // One chat per bot (B3): no /new or /clear. /y and /n come from a live OK, not from here.
    for (const q of ["new", "clear", "fresh", "approve", "deny"]) expect(names(q), q).toEqual([]);
    // Pages, pickers, verbs, help and the terminal are later units'; canvas is no place here.
    for (const q of ["canvas", "memory page", "model", "pair", "terminal", "list commands"]) expect(names(q), q).toEqual([]);
  });

  it("sends navigate commands to places this app has", () => {
    const pickOf = (q: string) => group(q, "commands")[0]?.pick;
    expect(pickOf("jump to home")).toEqual({ kind: "place", to: "/home" });
    expect(pickOf("jump to chat")).toEqual({ kind: "bot", botId: "exec" });
    expect(pickOf("jump to settings")).toBeUndefined();
  });

  it("adds the custom commands (command.list), which the composer runs", () => {
    expect(group("stand", "commands")[0]).toMatchObject({ title: "/standup", kind: "command", pick: { kind: "draft", text: "/standup " } });
  });

  it("opens a task in its bot's Tasks tab, by owner or by the chat it was given in", () => {
    expect(group("tidy", "tasks")[0]).toMatchObject({ kind: "task", pick: { kind: "panel", botId: "forge", tab: "tasks" } });
    expect(group("stand-up", "tasks")[0]?.pick).toEqual({ kind: "panel", botId: "forge", tab: "tasks" });
  });

  it("finds notes by title or body and opens Cindro's Library", () => {
    const notes = group("zebra", "notes");
    expect(notes.map((h) => h.title)).toEqual(["Zebra notes", "Groceries"]);
    expect(notes[1]).toMatchObject({ kind: "note", pick: { kind: "panel", botId: "exec", tab: "library" } });
  });

  it("lists the app's places and only Core's custom pages, never its built-in page set", () => {
    const pages = (q: string) => group(q, "pages");
    expect(pages("updat").map((h) => h.pick)).toEqual([{ kind: "place", to: "/inbox/$segment", segment: "updates" }]);
    expect(pages("inbox")[0]?.pick).toEqual({ kind: "place", to: "/inbox/$segment", segment: "needs-you" });
    expect(pages("home").map((h) => h.title)).toEqual(["Home"]);
    expect(pages("home")[0]?.pick).toEqual({ kind: "place", to: "/home" });
    expect(pages("mcp")).toEqual([]);
    expect(pages("memory")).toEqual([]);
    expect(pages("zebra board")[0]).toMatchObject({ title: "Zebra board", kind: "page", pick: { kind: "draft", text: "Show me the Zebra board page" } });
  });

  it("finds the Cindro sheet's tiles by what they hold", () => {
    expect(group("theme", "settings")[0]).toMatchObject({ title: "You", kind: "setting", pick: { kind: "sheet", tile: "you" } });
    expect(group("vault", "settings")[0]?.pick).toEqual({ kind: "sheet", tile: "safety" });
  });

  // S12 review (plan M8): the sheet's rows, after its tiles, with the row to focus.
  it("finds the Cindro sheet's rows too, and hides host-only rows on a phone", () => {
    const settings = (q: string, role?: "admin" | "phone") => group(q, "settings", {}, role ? { ...SRC, role } : SRC);
    expect(settings("voice").find((h) => h.title === "Voice")).toMatchObject({ detail: "You", kind: "setting", pick: { kind: "sheet", tile: "you", row: "voice" } });
    expect(settings("browser extension").map((h) => h.title)).toContain("Browser extension");
    expect(settings("browser extension", "phone").map((h) => h.title)).not.toContain("Browser extension");
  });

  it("ranks a match at any word's start first and keeps five rows a group", () => {
    const many: Sources = { ...SRC, notes: Array.from({ length: 8 }, (_, i) => ({ id: `n${String(i)}`, title: i === 7 ? "Pear tart" : `Spear ${String(i)}` })) };
    const notes = group("pear", "notes", {}, many);
    expect(notes).toHaveLength(5);
    expect(notes[0]?.title).toBe("Pear tart");
    const later: Sources = { ...SRC, notes: [{ id: "a", title: "Bazebra" }, { id: "b", title: "azebra zebra" }] };
    expect(group("zebra", "notes", {}, later).map((h) => h.title)).toEqual(["azebra zebra", "Bazebra"]);
  });

  it("matches one letter on titles only, not deep in descriptions", () => {
    expect(group("z", "skills")).toEqual([]);
    expect(group("z", "notes").map((h) => h.title)).toEqual(["Zebra notes"]);
  });

  it("gives every row a unique id", () => {
    const ids = buildGroups("e", SRC, {}).flatMap((g) => g.hits.map((h) => h.id));
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("snippet (S10)", () => {
  it("keeps short words whole", () => {
    expect(snippet("Remember the zebra plan", "zebra")).toBe("Remember the zebra plan");
  });

  it("shows the line that holds the match, whitespace collapsed", () => {
    expect(snippet("First line\n\nthe   zebra\tplan\nlast", "zebra")).toBe("the zebra plan");
  });

  it("starts near the match at a word boundary, marked with …", () => {
    const long = "Update the travel plan and record progress with a checkpoint after each step of the zebra migration";
    const s = snippet(long, "zebra");
    expect(s.startsWith("…")).toBe(true);
    expect(s).toContain("zebra migration");
    expect(s.length).toBeLessThan(long.length);
    expect(s.slice(1, 2)).not.toBe(" ");
  });
});

describe("splitMatch (S10)", () => {
  it("splits a title around its match, any case", () => {
    expect(splitMatch("Zebra launch", "zeb")).toEqual(["", "Zeb", "ra launch"]);
    expect(splitMatch("my zebra", "ZEBRA")).toEqual(["my ", "zebra", ""]);
    expect(splitMatch("Forge", "x")).toBeUndefined();
  });
});

describe("coverageLine (S10)", () => {
  const all = { chats: "searched", memories: "searched", bots: "searched", skills: "searched", tasks: "searched", notes: "searched", commands: "searched", places: "searched" } as const;

  it("says what was searched, and what isn't searchable yet", () => {
    expect(coverageLine(all)).toBe("Searched chats, memories, bots, skills, tasks, notes, commands and places. Inbox and files aren't searchable yet.");
  });

  it("says chats and memories are still coming", () => {
    expect(coverageLine({ ...all, chats: "pending", memories: "pending" })).toBe(
      "Searched bots, skills, tasks, notes, commands and places. Still looking in chats and memories… Inbox and files aren't searchable yet.",
    );
  });

  it("says nothing remote was searched for one letter", () => {
    expect(coverageLine({ ...all, chats: "short", memories: "short" })).toContain("Chats and memories weren't searched: type two letters.");
    expect(coverageLine({ ...all, chats: "short", memories: "short" })).not.toMatch(/Searched chats|memories,/);
  });

  it("says offline sources weren't searched", () => {
    expect(coverageLine({ ...all, chats: "offline", memories: "offline", tasks: "offline" })).toContain("Offline: chats, memories and tasks weren't searched.");
  });

  it("drops a source that failed, local or remote", () => {
    const line = coverageLine({ ...all, memories: "failed", skills: "failed" });
    expect(line).toBe("Searched chats, bots, tasks, notes, commands and places. Couldn't search memories or skills. Inbox and files aren't searchable yet.");
  });
});
