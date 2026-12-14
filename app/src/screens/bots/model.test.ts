/**
 * S03 Bots index model (DESIGN §6.4, FEATURES P.one-chat-per-bot, P.bots-nav-pinning,
 * M.subagent-tree): one row per bot, pins in their order, and the live subagent tree.
 */
import { describe, expect, it } from "vitest";
import { ago, botRows, moveBy, movePin, PIN_CAP, pinnedFaces, samePins, sortRows, subagentTree, togglePin } from "./model";

const bot = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  name: (id[0] ?? "").toUpperCase() + id.slice(1),
  kind: "specialist",
  archived: false,
  standing_session_id: `s_${id}`,
  face: { body: "blob", colour: "#E8EAED", state: "idle" },
  ...over,
});

describe("botRows", () => {
  it("lists each bot once, even when Core sends it twice; the last copy wins", () => {
    const rows = botRows([bot("forge"), bot("exec", { kind: "executive", name: "Cindro" }), bot("forge", { name: "Forge 2" })]);
    expect(rows.map((r) => r.id)).toEqual(["exec", "forge"]);
    expect(rows.find((r) => r.id === "forge")?.name).toBe("Forge 2");
  });

  it("puts the executive first, then the rest by name", () => {
    const rows = botRows([bot("zed"), bot("ada"), bot("exec", { kind: "executive", name: "Cindro" })]);
    expect(rows.map((r) => r.id)).toEqual(["exec", "ada", "zed"]);
  });

  it("drops archived bots and workers (they have no chat)", () => {
    const rows = botRows([bot("exec", { kind: "executive" }), bot("old", { archived: true }), bot("w1", { kind: "worker" })]);
    expect(rows.map((r) => r.id)).toEqual(["exec"]);
  });

  it("carries the face, colour and standing chat; a missing chat is undefined", () => {
    const [r] = botRows([bot("exec", { kind: "executive", standing_session_id: "", face: { body: "orb", colour: "#112233", state: "happy" } })]);
    expect(r).toMatchObject({ id: "exec", body: "orb", color: "#112233", faceState: "happy" });
    expect(r?.sessionId).toBeUndefined();
  });

  it("puts a bot that needs you right under the executive, the rest staying by name", () => {
    const rows = botRows([bot("zed"), bot("ada"), bot("mia"), bot("exec", { kind: "executive", name: "Cindro" })]);
    expect(sortRows(rows, new Set(["zed"])).map((r) => r.id)).toEqual(["exec", "zed", "ada", "mia"]);
    expect(sortRows(rows, new Set(["mia", "zed", "exec"])).map((r) => r.id)).toEqual(["exec", "mia", "zed", "ada"]);
    expect(sortRows(rows, new Set()).map((r) => r.id)).toEqual(["exec", "ada", "mia", "zed"]);
  });

  it("ignores rows without an id", () => {
    expect(botRows([{ name: "nobody" }, bot("exec", { kind: "executive" })]).map((r) => r.id)).toEqual(["exec"]);
  });
});

describe("pins", () => {
  const rows = botRows([bot("exec", { kind: "executive" }), bot("forge"), bot("scout")]);

  it("shows the pinned faces in pin order, skipping ids that aren't bots any more", () => {
    expect(pinnedFaces(rows, ["scout", "gone", "exec"]).map((r) => r.id)).toEqual(["scout", "exec"]);
  });

  it("toggles a pin on at the end and off again", () => {
    expect(togglePin(["exec"], "forge")).toEqual(["exec", "forge"]);
    expect(togglePin(["exec", "forge"], "exec")).toEqual(["forge"]);
  });

  it("stops at Core's 24-pin cap: a 25th pin changes nothing", () => {
    const full = Array.from({ length: PIN_CAP }, (_, i) => `b${String(i)}`);
    expect(togglePin(full, "one-more")).toEqual(full);
    expect(togglePin(full, "b3")).toHaveLength(PIN_CAP - 1);
  });

  it("moves a pin one place within what is shown; at an edge nothing changes", () => {
    expect(moveBy(["a", "b", "c"], "a", 1)).toEqual(["b", "a", "c"]);
    expect(moveBy(["a", "b", "c"], "c", -1)).toEqual(["a", "c", "b"]);
    expect(moveBy(["a", "b", "c"], "a", -1)).toEqual(["a", "b", "c"]);
    expect(moveBy(["a", "b", "c"], "c", 1)).toEqual(["a", "b", "c"]);
    expect(moveBy(["a", "b"], "zz", 1)).toEqual(["a", "b"]);
  });

  it("compares two pin lists by order", () => {
    expect(samePins(["a", "b"], ["a", "b"])).toBe(true);
    expect(samePins(["a", "b"], ["b", "a"])).toBe(false);
    expect(samePins(["a"], ["a", "b"])).toBe(false);
  });

  it("moves a pin to a new place, clamped to the ends, without touching the input", () => {
    const pins = ["a", "b", "c"];
    expect(movePin(pins, "a", 2)).toEqual(["b", "c", "a"]);
    expect(movePin(pins, "c", -4)).toEqual(["c", "a", "b"]);
    expect(movePin(pins, "b", 9)).toEqual(["a", "c", "b"]);
    expect(movePin(pins, "zz", 0)).toEqual(pins);
    expect(pins).toEqual(["a", "b", "c"]);
  });
});

describe("subagentTree", () => {
  const rows = botRows([bot("exec", { kind: "executive" }), bot("forge")]);
  const agent = (id: string, parent: string, over: Record<string, unknown> = {}) => ({
    id, title: `Agent ${id}`, parent_session_id: parent, running: true, state: "running", created: 1, ...over,
  });

  it("nests each subagent under the bot whose chat started it, with a ✦ count of all below", () => {
    const t = subagentTree([agent("a1", "s_exec"), agent("a2", "a1"), agent("f1", "s_forge")], rows, {});
    expect(t.byBot.exec?.map((n) => n.id)).toEqual(["a1"]);
    expect(t.byBot.exec?.[0]?.children.map((n) => n.id)).toEqual(["a2"]);
    expect(t.count.exec).toBe(2);
    expect(t.count.forge).toBe(1);
  });

  it("makes orphans roots", () => {
    const t = subagentTree([agent("o1", ""), agent("o2", "s_unknown"), agent("o3", "o2")], rows, {});
    expect(t.orphans.map((n) => n.id)).toEqual(["o1", "o2"]);
    expect(t.orphans[1]?.children.map((n) => n.id)).toEqual(["o3"]);
    expect(t.count.exec).toBeUndefined();
  });

  it("drops finished ones: not running in Core, or seen ending here", () => {
    const t = subagentTree(
      [agent("a1", "s_exec", { running: false, state: "idle" }), agent("a2", "s_exec"), agent("a3", "s_exec"), agent("a4", "s_exec")],
      rows,
      { a2: { finishedAt: 5, working: false }, a3: { error: "boom", working: false }, a4: { working: true } },
    );
    expect(t.byBot.exec?.map((n) => n.id)).toEqual(["a4"]);
    expect(t.count.exec).toBe(1);
  });

  it("drops a finished parent's children with it", () => {
    const t = subagentTree([agent("a1", "s_exec", { running: false }), agent("a2", "a1")], rows, {});
    expect(t.byBot.exec ?? []).toEqual([]);
    expect(t.orphans).toEqual([]);
  });

  it("never lists a bot's own standing chat as a subagent (Core gives specialists' chats an agent name)", () => {
    const t = subagentTree(
      [
        agent("s_forge", "", { standing_bot_id: "forge", agent: "forge" }),
        agent("s_side", "", { standing_bot_id: "forge" }),
        agent("s_exec", ""),
        agent("f1", "s_forge"),
      ],
      rows,
      {},
    );
    expect(t.orphans).toEqual([]);
    expect(t.byBot.forge?.map((n) => n.id)).toEqual(["f1"]);
  });

  it("nests under a bot through any of its chats the store knows (side chats, a chat made after bots.list)", () => {
    const noExecChat = botRows([bot("exec", { kind: "executive", standing_session_id: "" }), bot("forge")]);
    const t = subagentTree([agent("a1", "s_side"), agent("a2", "s_exec_new")], noExecChat, {}, { s_side: "forge", s_exec_new: "exec" });
    expect(t.byBot.forge?.map((n) => n.id)).toEqual(["a1"]);
    expect(t.byBot.exec?.map((n) => n.id)).toEqual(["a2"]);
    expect(t.orphans).toEqual([]);
    expect(t.unknownParents).toEqual([]);
  });

  it("names the parents it can't place, so the bots can be read again", () => {
    const t = subagentTree([agent("a1", "s_new"), agent("a2", "a1"), agent("a3", "")], rows, {});
    expect(t.unknownParents).toEqual(["s_new"]);
  });

  it("keeps a live subagent that waits on the user; drops a live one that went idle or failed", () => {
    const t = subagentTree(
      [
        agent("w", "s_exec", { running: false, live: true, state: "waiting_action" }),
        agent("i", "s_exec", { running: false, live: true, state: "idle" }),
        agent("e", "s_exec", { running: false, live: true, state: "worker_failed" }),
        agent("x", "s_exec", { running: false, live: false, state: "running" }),
      ],
      rows,
      {},
    );
    expect(t.byBot.exec?.map((n) => n.id)).toEqual(["w"]);
  });

  it("carries the owning bot and when each started, for its link and its clock", () => {
    const t = subagentTree([agent("a1", "s_exec", { created: 1000 }), agent("a2", "a1", { created: 2000 }), agent("o", "")], rows, {});
    expect(t.byBot.exec?.[0]).toMatchObject({ id: "a1", botId: "exec", created: 1000 });
    expect(t.byBot.exec?.[0]?.children[0]).toMatchObject({ id: "a2", botId: "exec", created: 2000 });
    expect(t.orphans[0]?.botId).toBeUndefined();
  });

  it("never loops on a cycle", () => {
    const t = subagentTree([agent("x", "y"), agent("y", "x")], rows, {});
    expect(t.orphans.map((n) => n.id)).toEqual(["x", "y"]);
    expect(t.orphans.flatMap((n) => n.children)).toEqual([]);
  });
});

describe("ago", () => {
  const now = 10 * 86_400_000;
  it("says how long ago, in the row's short form", () => {
    expect(ago(now - 20_000, now)).toBe("now");
    expect(ago(now - 12 * 60_000, now)).toBe("12 min");
    expect(ago(now - 3 * 3_600_000, now)).toBe("3 h");
    expect(ago(now - 3 * 86_400_000, now)).toBe("3 d");
  });
  it("treats a time in the future (clock skew) as now", () => {
    expect(ago(now + 60_000, now)).toBe("now");
  });
});
