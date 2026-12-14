/**
 * L01 live: the Stage's methods against a real jarvisd through the app's own schemas (WsLink.call
 * parses every answer). A fresh Core in CI has no agent desktop (no sway), so the computer is
 * asleep, the controls can't be taken and input is refused; the budget, the lease and the
 * takeover status still answer. Set JARVISD.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../../src/protocol/contractA/methods";
import { CoreError } from "../../src/protocol/contractA/errors";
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

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof CoreError ? e.code : String(e);
  }
}

const desktop = process.env.CINDRO_AGENT_DESKTOP === "1";

describe("the Stage against live jarvisd", () => {
  it("agent_desktop.info by bot says where it runs; the schema keeps no diagnostic", async () => {
    const info = await link().call("agent_desktop.info", { bot_id: "exec" });
    expect(["cindro-core", "local"]).toContain(info.location);
    expect(typeof info.up).toBe("boolean");
    expect(typeof info.isolated).toBe("boolean");
    expect(info).not.toHaveProperty("diagnostic");
    expect(info).not.toHaveProperty("desk_id");
  });

  it("desktop.takeover.status: a bot with no computer session is no_agent_desktop; by session it answers", async () => {
    // A bot target resolves the bot's viewing session; a fresh bot has none yet.
    expect(["ok", "no_agent_desktop"]).toContain(await code(link().call("desktop.takeover.status", { bot_id: "exec" })));
    const standing = (await link().callRaw("bots.standing", { id: "exec" })) as { session_id?: string };
    if (!standing.session_id) throw new Error("bots.standing gave no session_id");
    const s = await link().call("desktop.takeover.status", { session_id: standing.session_id });
    expect(s.held_by_you).toBe(false);
    expect(typeof s.user_control).toBe("boolean");
    expect(s).not.toHaveProperty("diagnostic");
  });

  it("desktop.budget.get answers the limits and whether they are enforced", async () => {
    const b = await link().call("desktop.budget.get", {});
    expect(b.cpu_percent).toBeGreaterThanOrEqual(25);
    expect(b.memory_mib).toBeGreaterThanOrEqual(512);
    expect(typeof b.enforced).toBe("boolean");
  });

  it("the viewing lease is taken and let go", async () => {
    await expect(link().call("widget.viewing", { scope: "desktop-bot:exec", kind: "desktop", active: true })).resolves.toEqual({ ok: true });
    await expect(link().call("widget.viewing", { scope: "desktop-bot:exec", kind: "desktop", active: false })).resolves.toEqual({ ok: true });
  });

  it.skipIf(desktop)("without the controls, apps and input are refused", async () => {
    expect(["user_control_required", "desktop_starting", "desktop_unavailable", "no_agent_desktop"]).toContain(await code(link().call("desktop.apps", { bot_id: "exec", operation: "list" })));
    expect(["user_control_required", "desktop_starting", "desktop_unavailable", "no_agent_desktop"]).toContain(
      await code(link().call("desktop.input", { bot_id: "exec", event: { kind: "click", nx: 0.5, ny: 0.5, button: "left" } }, { secure: true })),
    );
  });

  it("the mirror is the phone's: the admin link has no mirror.start", async () => {
    expect(await code(link().callRaw("mirror.start", { session_id: "s_none" }))).toBe("unknown_method");
  });
});
