/**
 * S07 live: the job methods against a real jarvisd through the app's own schemas (WsLink.call
 * parses every answer). The worker runs on the mock brain (`settings.set default_brain api`: the
 * harness's codex and claude stubs exit 127). Set JARVISD.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../../src/protocol/contractA/methods";
import { WsLink } from "../../src/protocol/link/WsLink";
import { startJarvisd, type Jarvisd } from "./harness/jarvisd";
import { trackFailures } from "./harness/failures";
import { startMockBrain, type MockBrain } from "./harness/mockBrain";
import { apiChat, MOCK_MODEL, untilEvent } from "./harness/session";

const failed = trackFailures();
let d: Jarvisd | undefined;
let brain: MockBrain | undefined;
let admin: WsLink | undefined;

beforeAll(async () => {
  brain = await startMockBrain([
    {
      when: (r) => r.lastUserText().includes("JOB_LIVE"),
      call: [{ name: "start_job", args: { title: "Tidy the downloads", instructions: "Sort files in Downloads by type.", status: "Starting a job" } }],
    },
    // The worker's turn streams slowly, so the job is still running when it is stopped.
    { when: (r) => r.lastUserText().includes("Sort files in Downloads"), say: "Sorting the files by type now, one folder at a time.", delayMs: 5_000 },
  ]);
  d = await startJarvisd({ mockBrain: brain });
  admin = new WsLink({ url: d.url, token: d.adminToken });
  await admin.connect();
  await admin.callRaw("settings.set", { patch: { default_brain: "api", default_model: MOCK_MODEL } });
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

describe("S07 methods against a live jarvisd", () => {
  it("start_job's job: job.changed, jobs.get with steps, jobs.cancel once, then not again; respond is refused", async () => {
    const sid = await apiChat(link());
    await link().callRaw("session.subscribe", { session_ids: [sid] });
    await link().callRaw("session.send", { session_id: sid, text: "JOB_LIVE: tidy my downloads" });

    const changed = await untilEvent(link(), "job.changed", (j) => j.session_id === sid && j.title === "Tidy the downloads", 30_000);
    const id = String(changed.id);
    expect(changed.state === "queued" || changed.state === "running").toBe(true);
    expect(typeof changed.active).toBe("boolean");

    // The tool result names the job, so the ghost card can find it.
    const result = await untilEvent(link(), "session.event", (e) => e.session_id === sid && (e.ev as { kind?: string } | undefined)?.kind === "tool_result", 30_000);
    expect(JSON.stringify((result.ev as { output?: unknown }).output)).toContain(id);

    const got = await link().call("jobs.get", { id });
    expect(got.job.id).toBe(id);
    expect(Array.isArray(got.job.steps)).toBe(true);

    // jobs.respond answers a coding agent's permission only: for a plain job Core says not_found
    // ("No such coding job."), so the app offers Allow and Deny only on a coding card.
    await expect(link().call("jobs.respond", { id, allow: true })).rejects.toMatchObject({ code: "not_found" });

    await expect(link().call("jobs.cancel", { id })).resolves.toMatchObject({ cancelled: true, id, state: "cancelled" });
    const ended = await untilEvent(link(), "job.changed", (j) => j.id === id && j.state === "cancelled", 15_000);
    expect(ended.error).toBe("Stopped by the user.");
    expect(ended.active).toBe(false);
    await expect(link().call("jobs.cancel", { id })).resolves.toMatchObject({ cancelled: false });
    await brain?.drained(10_000);
  }, 120_000);
});
