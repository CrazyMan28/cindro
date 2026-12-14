/**
 * L02 live: the Code and Browser stages' methods against a real jarvisd through the app's own schemas (WsLink.call
 * parses every answer). A fresh Core in CI has no coding laptop and no agent desktop, so jobs are
 * unknown and the browser has no computer; the refusals still prove each method and shape.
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


describe("the Code and Browser stages against live jarvisd", () => {
  it("jobs.list answers a chat's jobs, and keeps no prompt", async () => {
    const standing = (await link().callRaw("bots.standing", { id: "exec" })) as { session_id?: string };
    if (!standing.session_id) throw new Error("bots.standing gave no session_id");
    const r = await link().call("jobs.list", { session_id: standing.session_id });
    expect(Array.isArray(r.jobs)).toBe(true);
    for (const j of r.jobs) expect(j).not.toHaveProperty("instructions");
  });

  it("jobs.message and jobs.respond to an unknown job are not_found", async () => {
    expect(await code(link().call("jobs.message", { id: "job_nope", text: "hello" }))).toBe("not_found");
    expect(await code(link().call("jobs.respond", { id: "job_nope", allow: true }))).toBe("not_found");
  });

  it("desktop.browser: both targets are bad_request; an unknown operation is refused", async () => {
    expect(await code(link().callRaw("desktop.browser", { bot_id: "exec", session_id: "s_x", operation: "status", arguments: {} }))).toBe("bad_request");
    // Core checks the operation only once the computer is up (ControlServerDesktop.cpp: desktop_starting first).
    const unknown = await code(link().callRaw("desktop.browser", { bot_id: "exec", operation: "eval", arguments: {} }));
    expect(desktop ? ["bad_request"] : ["bad_request", "desktop_starting", "no_agent_desktop"]).toContain(unknown);
  });

  it.skipIf(desktop)("desktop.browser status for a bot with no computer is refused in a known code", async () => {
    expect(["no_agent_desktop", "desktop_starting", "desktop_unavailable"]).toContain(await code(link().call("desktop.browser", { bot_id: "exec", operation: "status", arguments: {} })));
  });

  it.skipIf(desktop)("a change without the controls is refused", async () => {
    expect(["user_control_required", "no_agent_desktop", "desktop_starting"]).toContain(
      await code(link().call("desktop.browser", { bot_id: "exec", operation: "navigate", arguments: { url: "https://example.com/" } })),
    );
  });

  it.runIf(desktop)("with an agent desktop: status gives an address and a screenshot is a PNG", async () => {
    const s = await link().call("desktop.browser", { bot_id: "exec", operation: "status", arguments: {} });
    expect(typeof s.url).toBe("string");
    const shot = await link().call("desktop.browser", { bot_id: "exec", operation: "screenshot", arguments: {} });
    expect(shot.image_b64?.startsWith("iVBOR")).toBe(true);
  });
});
