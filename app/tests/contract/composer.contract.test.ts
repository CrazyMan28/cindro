/**
 * S05 live: what the composer calls, against a real jarvisd, through the app's own schemas
 * (WsLink.call parses every answer). Set JARVISD.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../../src/protocol/contractA/methods";
import { WsLink } from "../../src/protocol/link/WsLink";
import { startJarvisd, type Jarvisd } from "./harness/jarvisd";
import { trackFailures } from "./harness/failures";
import { startMockBrain, type MockBrain } from "./harness/mockBrain";
import { apiChat } from "./harness/session";

const failed = trackFailures();
let d: Jarvisd | undefined;
let brain: MockBrain | undefined;
let admin: WsLink | undefined;

beforeAll(async () => {
  brain = await startMockBrain([]);
  d = await startJarvisd({ mockBrain: brain });
  admin = new WsLink({ url: d.url, token: d.adminToken });
  await admin.connect();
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

describe("S05 methods against a live jarvisd", () => {
  it("the / menu's sources parse: manifest commands, custom commands, skills, agents, brains", async () => {
    const m = await link().call("ui.manifest.get", {});
    expect(m.commands.some((c) => c.name === "stop" && c.kind === "session")).toBe(true);
    const cmds = await link().call("command.list", {});
    expect(Array.isArray(cmds.commands)).toBe(true);
    const skills = await link().call("skills.list", {});
    expect(skills.skills.length).toBeGreaterThan(0);
    const agents = await link().call("agents.list", {});
    expect(Array.isArray(agents.agents)).toBe(true);
    const brains = await link().call("model.list", {});
    expect(typeof brains.brain).toBe("string");
    expect(brains.models.length).toBeGreaterThan(0);
  });

  it("a skill invoke answers the message to send", async () => {
    const skills = await link().call("skills.list", {});
    const name = skills.skills[0]?.name ?? "";
    const r = await link().call("skills.invoke", { name, args: "hello" });
    expect(r.message.length).toBeGreaterThan(0);
  });

  it("models.capabilities lists models with a vision flag", async () => {
    const r = await link().call("models.capabilities", {});
    expect(r.models.length).toBeGreaterThan(0);
    expect(typeof r.models[0]?.vision).toBe("boolean");
  });

  it("plan.enter and plan.exit flip plan.status for one chat", async () => {
    const sid = await apiChat(link());
    expect(await link().call("plan.status", { session_id: sid })).toMatchObject({ restricted: false });
    await link().call("plan.enter", { session_id: sid });
    expect(await link().call("plan.status", { session_id: sid })).toMatchObject({ restricted: true, source: "self" });
    await link().call("plan.exit", { session_id: sid });
    expect(await link().call("plan.status", { session_id: sid })).toMatchObject({ restricted: false });
  });

  it("session.send takes images and a time zone", async () => {
    const sid = await apiChat(link());
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const r = await link().callRaw("session.send", { session_id: sid, text: "look", images: [{ mime: "image/png", b64: png }], time_zone: "Europe/London" });
    expect(r).toMatchObject({ accepted: true });
  });
});
