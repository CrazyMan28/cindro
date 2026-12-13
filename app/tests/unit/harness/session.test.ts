/**
 * F07 review: untilEvent hands each matching event out once, so a second wait for the same
 * event name gets the next event, not the first one again.
 */
import { describe, expect, it } from "vitest";
import { FakeCore, FakeLink } from "../../../src/protocol/link/FakeLink";
import { untilEvent } from "../../contract/harness/session";

async function linked() {
  const core = new FakeCore();
  const link = new FakeLink(core);
  await link.connect();
  return { core, link };
}

describe("untilEvent", () => {
  it("finds an event seen before the wait, and gives each event out once", async () => {
    const { core, link } = await linked();
    const first = untilEvent(link, "question.asked", () => true, 1_000);
    core.emit("question.asked", { question_id: "q1" });
    expect((await first).question_id).toBe("q1");
    core.emit("question.asked", { question_id: "q2" });
    expect((await untilEvent(link, "question.asked", () => true, 1_000)).question_id).toBe("q2");
    await expect(untilEvent(link, "question.asked", () => true, 150)).rejects.toThrow(/no question\.asked within 150 ms/);
  });

  it("leaves events that did not match for a later wait", async () => {
    const { core, link } = await linked();
    const wantB = untilEvent(link, "question.asked", (q) => q.question_id === "b", 1_000);
    core.emit("question.asked", { question_id: "a" });
    core.emit("question.asked", { question_id: "b" });
    expect((await wantB).question_id).toBe("b");
    expect((await untilEvent(link, "question.asked", () => true, 1_000)).question_id).toBe("a");
  });
});
