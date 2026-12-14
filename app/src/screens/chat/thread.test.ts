/**
 * S04 thread model (DESIGN §6.5, FEATURES P.copy-button, P.thinking-indicator, P.reply-chips,
 * P.simple-detailed, P.chat-history-windowed): every `ev.kind` Core sends becomes a thread item.
 */
import { describe, expect, it } from "vitest";
import { anchorKey, historyParams, MAX_SHOWN, restoreAnchor, threadItems, thinkingLabel, type Row } from "./thread";

let seq = 0;
const row = (ev: Record<string, unknown>, ts = 1_000 + seq * 1_000): Row => ({ seq: seq++, ts, ev });
const reset = () => { seq = 0; };

describe("threadItems", () => {
  it("shows user and assistant messages in order", () => {
    reset();
    const items = threadItems([row({ kind: "message", role: "user", text: "hi" }), row({ kind: "message", role: "assistant", text: "hello" })], { detail: "simple" });
    expect(items.map((i) => (i.type === "message" ? `${i.role}:${i.text}` : i.type))).toEqual(["user:hi", "assistant:hello"]);
  });

  it("hides aside text in Simple and shows it in Detailed", () => {
    reset();
    const rows = [row({ kind: "message", role: "assistant", text: "note to self", aside: true }), row({ kind: "message", role: "assistant", text: "Done." })];
    expect(threadItems(rows, { detail: "simple" }).map((i) => (i.type === "message" ? i.text : ""))).toEqual(["Done."]);
    expect(threadItems(rows, { detail: "detailed" }).filter((i) => i.type === "message")).toHaveLength(2);
  });

  it("caps a message on screen at 12k characters and keeps the full text for Copy", () => {
    reset();
    const long = "x".repeat(MAX_SHOWN + 500);
    const [m] = threadItems([row({ kind: "message", role: "assistant", text: long })], { detail: "simple" });
    expect(m?.type).toBe("message");
    if (m?.type !== "message") return;
    expect(m.text).toHaveLength(MAX_SHOWN);
    expect(m.full).toHaveLength(MAX_SHOWN + 500);
    expect(m.truncated).toBe(true);
    expect(MAX_SHOWN).toBe(12_000);
  });

  it("makes one thinking block per turn, timed from the event timestamps", () => {
    reset();
    const items = threadItems(
      [row({ kind: "turn_started" }, 1_000), row({ kind: "thinking", text: "Let me see" }, 2_000), row({ kind: "thinking", text: " the logs" }, 3_000), row({ kind: "message", role: "assistant", text: "Found it" }, 9_000)],
      { detail: "simple" },
    );
    const t = items.find((i) => i.type === "thinking");
    expect(t).toMatchObject({ type: "thinking", text: "Let me see the logs", start: 2_000, end: 9_000 });
    expect(items.filter((i) => i.type === "thinking")).toHaveLength(1);
  });

  it("reads Thinking… Ns while live and Thought for Ns once it ends", () => {
    expect(thinkingLabel({ start: 2_000, end: undefined }, 6_500)).toBe("Thinking… 4s");
    expect(thinkingLabel({ start: 2_000, end: 9_000 }, 60_000)).toBe("Thought for 7s");
    expect(thinkingLabel({ start: 2_000, end: 2_100 }, 60_000)).toBe("Thought for 1s");
  });

  it("pairs tool calls with their results, in Detailed only", () => {
    reset();
    const rows = [row({ kind: "tool_call", call_id: "c1", name: "read_file", args: { path: "a.txt" } }), row({ kind: "tool_result", call_id: "c1", ok: true, output: "hello" })];
    expect(threadItems(rows, { detail: "simple" })).toEqual([]);
    const [t] = threadItems(rows, { detail: "detailed" });
    expect(t).toMatchObject({ type: "tool", name: "read_file", args: { path: "a.txt" }, output: "hello", ok: true });
  });

  it("shows cards, attachments, diffs and errors in both levels; usage in Detailed only", () => {
    reset();
    const rows = [
      row({ kind: "chat_card", card_id: "k1", card_type: "widget", title: "Weather", spec: {} }),
      row({ kind: "attachment", file_id: "f1", name: "shot.png", mime: "image/png", size: 2048, caption: "the screen" }),
      row({ kind: "diff", path: "src/a.ts", diff: "--- a\n+++ b\n@@\n-old\n+new\n+more" }),
      row({ kind: "usage", input_tokens: 10, output_tokens: 20, model: "m-1" }),
      row({ kind: "error", message: "The brain stopped answering." }),
    ];
    expect(threadItems(rows, { detail: "simple" }).map((i) => i.type)).toEqual(["card", "attachment", "diff", "error"]);
    expect(threadItems(rows, { detail: "detailed" }).map((i) => i.type)).toEqual(["card", "attachment", "diff", "usage", "error"]);
    const diff = threadItems(rows, { detail: "simple" }).find((i) => i.type === "diff");
    expect(diff).toMatchObject({ path: "src/a.ts", added: 2, removed: 1 });
  });

  it("marks a stopped turn", () => {
    reset();
    const items = threadItems([row({ kind: "message", role: "user", text: "go" }), row({ kind: "final", cancelled: true })], { detail: "simple" });
    expect(items.at(-1)?.type).toBe("stopped");
    expect(threadItems([row({ kind: "final" })], { detail: "simple" })).toEqual([]);
  });

  it("ignores the kinds that draw nothing", () => {
    reset();
    const rows = ["thread_started", "turn_started", "message_delta", "widget_state", "approval", "driving.state", "mystery"].map((kind) => row({ kind }));
    expect(threadItems(rows, { detail: "detailed" })).toEqual([]);
  });

  it("offers up to 4 reply chips under the latest send_message, until the user answers", () => {
    reset();
    const ask = row({ kind: "message", role: "assistant", text: "Which one?", via: "send_message", suggested_replies: ["A", "B", "C", "D", "E"] });
    const open = threadItems([ask], { detail: "simple" });
    expect(open[0]?.type === "message" && open[0].chips).toEqual(["A", "B", "C", "D"]);
    const answered = threadItems([ask, row({ kind: "message", role: "user", text: "A" })], { detail: "simple" });
    expect(answered[0]?.type === "message" && answered[0].chips).toEqual([]);
    const older = threadItems([ask, row({ kind: "message", role: "assistant", text: "And?", via: "send_message" })], { detail: "simple" });
    expect(older[0]?.type === "message" && older[0].chips).toEqual([]);
  });

  it("gives every item a stable key from its seq", () => {
    reset();
    const items = threadItems([row({ kind: "message", role: "user", text: "a" }), row({ kind: "message", role: "assistant", text: "b" })], { detail: "simple" });
    expect(items.map((i) => i.key)).toEqual(["s0", "s1"]);
  });
});

describe("history paging", () => {
  it("asks for the latest 60 compact rows first, then 60 before the oldest", () => {
    expect(historyParams("s1")).toEqual({ session_id: "s1", compact: true, limit: 60, max_field_chars: 16000 });
    expect(historyParams("s1", 120)).toEqual({ session_id: "s1", compact: true, limit: 60, max_field_chars: 16000, before_seq: 120 });
  });
});

describe("the scroll anchor across Simple and Detailed", () => {
  it("keeps the first visible item, or the nearest one before it that still shows", () => {
    reset();
    const rows = [
      row({ kind: "message", role: "user", text: "a" }),
      row({ kind: "tool_call", call_id: "c", name: "x" }),
      row({ kind: "message", role: "assistant", text: "b" }),
    ];
    const detailed = threadItems(rows, { detail: "detailed" });
    const simple = threadItems(rows, { detail: "simple" });
    expect(anchorKey(detailed, 1)).toBe("s1");
    expect(restoreAnchor(simple, "s1")).toBe(0);
    expect(restoreAnchor(simple, "s2")).toBe(1);
    expect(restoreAnchor(detailed, "s0")).toBe(0);
  });
});

describe("start_job becomes a job card (S07)", () => {
  const start = (extra: Record<string, unknown> = {}) => row({ kind: "tool_call", name: "start_job", call_id: "c1", args: { title: "Fix CI", prompt: "go" }, ...extra });

  it("shows in Simple and Detailed as one job item, and never as a raw tool row", () => {
    reset();
    const rows = [start()];
    for (const detail of ["simple", "detailed"] as const) {
      const items = threadItems(rows, { detail });
      expect(items.map((i) => i.type)).toEqual(["job"]);
      const [j] = items;
      if (j?.type !== "job") return;
      expect(j).toMatchObject({ callId: "c1", title: "Fix CI", jobId: undefined, failed: false });
    }
  });

  it("learns the job id from the result's output", () => {
    reset();
    const [j] = threadItems([start(), row({ kind: "tool_result", call_id: "c1", ok: true, output: { job_id: "j9", state: "running" } })], { detail: "simple" });
    expect(j).toMatchObject({ type: "job", jobId: "j9", failed: false });
  });

  it("reads a JSON text output too", () => {
    reset();
    const [j] = threadItems([start(), row({ kind: "tool_result", call_id: "c1", ok: true, output: JSON.stringify({ job_id: "j7", state: "running" }) })], { detail: "simple" });
    expect(j).toMatchObject({ type: "job", jobId: "j7" });
  });

  it("a failed call is a job that did not start", () => {
    reset();
    const [j] = threadItems([start(), row({ kind: "tool_result", call_id: "c1", ok: false, output: "no worker" })], { detail: "simple" });
    expect(j).toMatchObject({ type: "job", jobId: undefined, failed: true });
  });

  it("carries the call's time, and a turn that ended with no result means it didn't start", () => {
    reset();
    const [open] = threadItems([start()], { detail: "simple" });
    expect(open).toMatchObject({ type: "job", at: 1_000, ended: false });
    reset();
    const [ended] = threadItems([start(), row({ kind: "final" })], { detail: "simple" });
    expect(ended).toMatchObject({ type: "job", ended: true, jobId: undefined });
    reset();
    const [settled] = threadItems([start(), row({ kind: "tool_result", call_id: "c1", ok: true, output: { job_id: "j1" } }), row({ kind: "final" })], { detail: "simple" });
    expect(settled).toMatchObject({ type: "job", ended: false, jobId: "j1" });
  });

  it("an empty call id never merges two calls", () => {
    reset();
    const items = threadItems([start({ call_id: "" }), start({ call_id: "" })], { detail: "simple" });
    expect(items).toHaveLength(2);
    const ids = items.map((i) => (i.type === "job" ? i.callId : ""));
    expect(new Set(ids).size).toBe(2);
    expect(ids).not.toContain("");
  });

  it("other tools stay Detailed-only tool rows", () => {
    reset();
    const rows = [row({ kind: "tool_call", name: "shell", call_id: "c2", args: {} })];
    expect(threadItems(rows, { detail: "simple" })).toEqual([]);
    expect(threadItems(rows, { detail: "detailed" }).map((i) => i.type)).toEqual(["tool"]);
  });
});
