/**
 * S07 live: the status line's Stop (`session.cancel` on the chat) ends the chat's running job, as
 * the app's Stop promises, against a real jarvisd. Its own daemon and mock brain, so each file's
 * script plays once. Set JARVISD.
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
      when: (r) => r.lastUserText().includes("JOB_STOP"),
      call: [{ name: "start_job", args: { title: "Sort the photos", instructions: "Sort the photos in Pictures by year.", status: "Starting a job" } }],
    },
    // The worker's turn streams slowly, so the job is still running when the chat is stopped.
    { when: (r) => r.lastUserText().includes("Sort the photos in Pictures"), say: "Sorting the photos by year now.", delayMs: 5_000 },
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

describe("S07 Stop against a live jarvisd", () => {
  it("session.cancel on the chat stops its running job: job.changed says cancelled", async () => {
    const sid = await apiChat(link());
    await link().callRaw("session.subscribe", { session_ids: [sid] });
    await link().callRaw("session.send", { session_id: sid, text: "JOB_STOP: sort my photos" });

    const changed = await untilEvent(link(), "job.changed", (j) => j.session_id === sid && j.title === "Sort the photos" && j.active === true, 30_000);
    const id = String(changed.id);
    await link().callRaw("session.cancel", { session_id: sid });
    const ended = await untilEvent(link(), "job.changed", (j) => j.id === id && j.state === "cancelled", 15_000);
    expect(ended.active).toBe(false);
    await expect(link().call("jobs.cancel", { id })).resolves.toMatchObject({ cancelled: false });
    await brain?.drained(10_000);
  }, 120_000);
});
