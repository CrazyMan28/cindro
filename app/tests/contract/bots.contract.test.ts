/**
 * S03 live: the methods Team reads and writes, against a real jarvisd, through the app's own
 * schemas (WsLink.call parses every answer). Set JARVISD to a built daemon.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../../src/protocol/contractA/methods";
import { WsLink } from "../../src/protocol/link/WsLink";
import { botRows, subagentTree } from "../../src/screens/bots/model";
import { startJarvisd, type Jarvisd } from "./harness/jarvisd";
import { trackFailures } from "./harness/failures";

const failed = trackFailures();
let d: Jarvisd | undefined;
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

beforeAll(async () => {
  d = await startJarvisd();
  admin = await open(d.url, d.adminToken);
  other = await open(d.url, d.adminToken);
}, 90_000);

afterAll(async () => {
  admin?.close();
  other?.close();
  await d?.stop({ failed: failed() });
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
    const sent = await link().call("agents.dispatch", { parent_session_id: s.session_id, task: "read the logs", system_prompt: "You read logs." });
    expect(sent.parent_session_id).toBe(s.session_id);
    const running = await link().call("agents.running", {});
    const bots = await link().call("bots.list", {});
    const mine = running.agents.find((a) => a.id === sent.session_id);
    expect(mine?.parent_session_id).toBe(s.session_id);
    const tree = subagentTree(running.agents, botRows(bots.bots), {});
    if (mine?.running) expect(tree.byBot.exec?.map((n) => n.id)).toContain(sent.session_id);
  });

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
