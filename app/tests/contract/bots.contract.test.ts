/**
 * S03 live: the methods Team reads and writes, against a real jarvisd, through the app's own
 * schemas (WsLink.call parses every answer). Set JARVISD to a built daemon. Turns go to the
 * mock brain, each held open a few seconds so the chats are running while the test looks.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../../src/protocol/contractA/methods";
import { WsLink } from "../../src/protocol/link/WsLink";
import { botRows, subagentTree } from "../../src/screens/bots/model";
import { startJarvisd, type Jarvisd } from "./harness/jarvisd";
import { trackFailures } from "./harness/failures";
import { startMockBrain, type MockBrain } from "./harness/mockBrain";
import { MOCK_MODEL, untilCalled } from "./harness/session";

const failed = trackFailures();
let d: Jarvisd | undefined;
let brain: MockBrain | undefined;
let admin: WsLink | undefined;
let other: WsLink | undefined;

async function open(url: string, token: string): Promise<WsLink> {
  const l = new WsLink({ url, token });
  for (let i = 0; i < 100; i++) {
    try {
      await l.connect();
      return l;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw new Error("could not connect");
}

/** Words streamed slowly enough that the turn stays running for several seconds. */
const SLOW = { say: "one two three four five six", delayMs: 1500 };

beforeAll(async () => {
  brain = await startMockBrain([
    { ...SLOW, when: (r) => r.lastUserText().includes("read the logs") },
    { ...SLOW, when: (r) => r.lastUserText().includes("hold this turn") },
  ]);
  d = await startJarvisd({ mockBrain: brain });
  admin = await open(d.url, d.adminToken);
  other = await open(d.url, d.adminToken);
}, 90_000);

afterAll(async () => {
  admin?.close();
  other?.close();
  await d?.stop({ failed: failed() });
  await brain?.close();
});

const link = () => {
  if (!admin) throw new Error("jarvisd did not start (see beforeAll)");
  return admin;
};

describe("S03 methods against a live jarvisd", () => {
  it("bots.list gives one row per bot, the executive first", async () => {
    const r = await link().call("bots.list", {});
    const rows = botRows(r.bots);
    expect(rows[0]?.id).toBe("exec");
    expect(new Set(rows.map((x) => x.id)).size).toBe(rows.length);
  });

  it("bots.standing makes the executive's chat; bots.panel and session.history read it", async () => {
    const s = await link().call("bots.standing", { id: "exec" });
    expect(s.session_id).toMatch(/^sess_/);
    const panel = await link().call("bots.panel", { id: "exec" });
    expect(panel.standing_session_id).toBe(s.session_id);
    const h = await link().call("session.history", { session_id: s.session_id });
    expect(Array.isArray(h.events)).toBe(true);
  });

  it("agents.dispatch from a bot's chat shows in agents.running and nests under that bot", async () => {
    const s = await link().call("bots.standing", { id: "exec" });
    const sent = await link().call("agents.dispatch", {
      parent_session_id: s.session_id,
      task: "read the logs",
      system_prompt: "You read logs.",
      brain: "api",
      model: MOCK_MODEL,
    });
    expect(sent.parent_session_id).toBe(s.session_id);
    const running = await untilCalled(
      () => link().call("agents.running", {}),
      (r) => r.agents.some((a) => a.id === sent.session_id && a.running === true),
      15_000,
    );
    const bots = await link().call("bots.list", {});
    const mine = running.agents.find((a) => a.id === sent.session_id);
    expect(mine?.parent_session_id).toBe(s.session_id);
    const tree = subagentTree(running.agents, botRows(bots.bots), {});
    expect(tree.byBot.exec?.map((n) => n.id)).toContain(sent.session_id);
    expect(tree.orphans.map((n) => n.id)).not.toContain(sent.session_id);
  }, 30_000);

  it("a specialist's own chat, mid-turn, is listed by agents.running but is never a subagent", async () => {
    const hired = (await link().callRaw("bots.hire", {
      bot: { name: "Forge" },
      agent_def: { description: "Builds things", system_prompt: "You build things.", brain: "api", model: MOCK_MODEL },
    })) as { bot?: { id?: string } };
    const id = hired.bot?.id ?? "";
    expect(id).not.toBe("");
    const s = await link().call("bots.standing", { id });
    await link().callRaw("session.switch_brain", { session_id: s.session_id, brain: "api", model: MOCK_MODEL });
    await link().callRaw("session.send", { session_id: s.session_id, text: "hold this turn" });
    const running = await untilCalled(
      () => link().call("agents.running", {}),
      (r) => r.agents.some((a) => a.id === s.session_id && a.running === true),
      15_000,
    );
    const row = running.agents.find((a) => a.id === s.session_id);
    expect(row?.standing_bot_id).toBe(id);
    const bots = await link().call("bots.list", {});
    const rows = botRows(bots.bots);
    expect(rows.find((r) => r.id === id)?.name).toBe("Forge");
    const tree = subagentTree(running.agents, rows, {});
    const listed = [...tree.orphans, ...Object.values(tree.byBot).flat()].map((n) => n.id);
    expect(listed).not.toContain(s.session_id);
  }, 30_000);

  it("ui.prefs.set{pins} saves the pins and tells every other client", async () => {
    const heard = new Promise<string>((ok) => {
      const off = other?.onEvent((e) => {
        if (e.event === "ui.prefs.changed") {
          off?.();
          ok(e.event);
        }
      });
    });
    const r = await link().call("ui.prefs.set", { pins: ["exec"] });
    expect(r.pins).toEqual(["exec"]);
    await expect(heard).resolves.toBe("ui.prefs.changed");
    const again = await other?.call("ui.prefs.get", {});
    expect(again?.pins).toEqual(["exec"]);
  });
});
