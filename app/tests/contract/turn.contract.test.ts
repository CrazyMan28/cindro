/**
 * F07 live test: one full scripted turn against a real jarvisd — the model asks the user a
 * question, starts a job once answered, proposes standing work that needs the user's OK, and
 * replies. Everything the app will show for a turn crosses the real protocol here.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../../src/protocol/contractA/methods/core";
import { WsLink } from "../../src/protocol/link/WsLink";
import { startJarvisd, type Jarvisd } from "./harness/jarvisd";
import { trackFailures } from "./harness/failures";
import { startMockBrain, type MockBrain } from "./harness/mockBrain";
import { allowWithPin, apiChat, history, untilCalled, untilEvent } from "./harness/session";

const failed = trackFailures();
let d: Jarvisd | undefined;
let brain: MockBrain | undefined;
let link: WsLink | undefined;

const lastTool = (r: { lastToolText(): string }) => r.lastToolText();

beforeAll(async () => {
  brain = await startMockBrain([
    {
      when: (r) => r.lastUserText().includes("LIVE_TURN"),
      call: [{ name: "ask_user", args: { question: "Which day should I start?", options: ["Today", "Tomorrow"], status: "Asking you" } }],
    },
    {
      when: (r) => r.lastUserText().includes("Today"),
      call: [{ name: "start_job", args: { title: "Tidy the notes", instructions: "Read the shared notes and tidy them.", status: "Starting a job" } }],
    },
    {
      when: (r) => lastTool(r).includes("job_"),
      call: [{ name: "order_propose", args: { title: "Morning tidy", kind: "prompt", every_min: 1440, instructions: "Tidy the shared notes.", status: "Proposing a routine" } }],
    },
    {
      when: (r) => /order/i.test(lastTool(r)),
      call: [{ name: "send_message", args: { text: "Started a job and proposed a morning tidy for your OK.", status: "Replying" } }],
    },
  ]);
  d = await startJarvisd({ mockBrain: brain });
  link = new WsLink({ url: d.url, token: d.adminToken });
  await link.connect();
}, 90_000);

afterAll(async () => {
  link?.close();
  await d?.stop({ failed: failed() });
  await brain?.close();
});

const live = () => {
  if (!d || !brain || !link) throw new Error("jarvisd did not start (see beforeAll)");
  return { d, brain, link };
};

describe("a full scripted turn against live jarvisd", () => {
  it("asks, starts a job, raises an approval, and replies", async () => {
    const { brain, link } = live();
    const sid = await apiChat(link);
    expect(brain.requests.length).toBe(0);

    await link.callRaw("session.send", { session_id: sid, text: "LIVE_TURN: tidy my notes every morning" });

    // 1) ask_user opens a question card; the answer becomes the model's next message.
    const asked = await untilEvent(link, "question.asked", (q) => String(q.question).includes("Which day"), 30_000);
    const qid = String(asked.question_id);
    await expect(link.callRaw("question.answer", { question_id: qid, answer: "Today" })).resolves.toMatchObject({ answered: true });

    // 2) start_job makes a job in this chat. Only that it exists: the harness keeps workers off
    // any real model (no CLI, no keys), so the worker itself fails, and `jobs.list` with the
    // session lists finished jobs too (plain `jobs.list {}` lists active ones only).
    const jobs = await untilCalled(() => link.callRaw("jobs.list", { session_id: sid }), (r) =>
      ((r as { jobs?: { title?: string }[] }).jobs ?? []).some((j) => j.title === "Tidy the notes"), 30_000);
    expect((jobs as { jobs: { title?: string }[] }).jobs.filter((j) => j.title === "Tidy the notes")).toHaveLength(1);

    // 3) order_propose raises a real approval; allowing it activates the order.
    const pending = await untilCalled(() => link.callRaw("approval.list", {}), (r) =>
      JSON.stringify(r).includes("Morning tidy"), 30_000);
    const approval = ((pending as { approvals?: { approval_id: string; question?: string; kind?: string }[] }).approvals ?? [])
      .find((a) => JSON.stringify(a).includes("Morning tidy"));
    expect(approval?.approval_id).toBeTruthy();
    expect(approval?.kind).toBe("standing_order");
    await allowWithPin(link, approval?.approval_id ?? "");
    await untilCalled(() => link.callRaw("proactive.orders.list", {}), (r) =>
      ((r as { orders?: { title?: string; state?: string }[] }).orders ?? []).some((o) => o.title === "Morning tidy" && o.state === "active"), 20_000);

    // 4) send_message is what the user reads.
    await untilCalled(() => history(link, sid), (evs) =>
      evs.some((e) => e.kind === "message" && e.role === "assistant" && String(e.text).includes("morning tidy")), 30_000);
    await brain.drained(10_000);
  }, 180_000);
});
