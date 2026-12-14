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
  it("command.invoke answers the prompt of a custom command (made with command.create)", async () => {
    await link().callRaw("command.create", { name: "contract-echo", description: "Echo for the contract test", action_kind: "prompt", body: "Say this back: {{ARGS}}" });
    const listed = await link().call("command.list", {});
    expect(listed.commands.some((c) => c.name === "contract-echo")).toBe(true);
    const r = await link().call("command.invoke", { name: "contract-echo", args: "hello" });
    expect(r.prompt).toContain("hello");
    await link().callRaw("command.remove", { name: "contract-echo" }).catch(() => undefined);
  });

  it("session.set_goals takes a chat's goals", async () => {
    const sid = await apiChat(link());
    await expect(link().call("session.set_goals", { session_id: sid, goals: "ship the release" })).resolves.toBeDefined();
  });

  it("session.create with the co-worker profile answers a session, or says why it can't", async () => {
    const r = await link().call("session.create", { profile: "coworker", target: "agent" }).then(
      (v) => ({ ok: true as const, v }),
      (e: unknown) => ({ ok: false as const, code: (e as { code?: string }).code ?? "" }),
    );
    if (r.ok) expect(r.v.session_id.length).toBeGreaterThan(0);
    else expect(r.code).not.toBe("unknown_method");
  });

  it("agents.dispatch takes parent_session_id (a missing agent is refused by name, not by shape)", async () => {
    const sid = await apiChat(link());
    const r = await link().call("agents.dispatch", { agent: "no-such-agent", task: "find prices", parent_session_id: sid }).then(
      () => "ok",
      (e: unknown) => (e as { code?: string }).code ?? "",
    );
    expect(r).not.toBe("bad_request");
    expect(r).not.toBe("unknown_method");
  });
});
