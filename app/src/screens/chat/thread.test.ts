/**
 * S04 thread model (DESIGN §6.5, FEATURES P.copy-button, P.thinking-indicator, P.reply-chips,
 * P.simple-detailed, P.chat-history-windowed): every `ev.kind` Core sends becomes a thread item.
 */
import { describe, expect, it } from "vitest";
import { pages } from "../../copy/strings";
import { anchorKey, heldAfter, historyParams, MAX_SHOWN, restoreAnchor, runningModel, threadItems, thinkingLabel, type Row } from "./thread";

let seq = 0;
const row = (ev: Record<string, unknown>, ts = 1_000 + seq * 1_000): Row => ({ seq: seq++, ts, ev });
const reset = () => { seq = 0; };

describe("threadItems", () => {
  it("shows user and assistant messages in order", () => {
    reset();
    const items = threadItems([row({ kind: "message", role: "user", text: "hi" }), row({ kind: "message", role: "assistant", text: "hello" })], { detail: "simple" });
    expect(items.map((i) => (i.type === "message" ? `${i.role}:${i.text}` : i.type))).toEqual(["user:hi", "assistant:hello"]);
  });

  it("a message with no visible text (a tool-only turn) makes no bubble, so no lone Copy", () => {
    reset();
    const rows = [row({ kind: "message", role: "assistant", text: "" }), row({ kind: "message", role: "assistant", text: "  \n " }), row({ kind: "message", role: "assistant", text: "Done." })];
    expect(threadItems(rows, { detail: "detailed" }).map((i) => (i.type === "message" ? i.text : i.type))).toEqual(["Done."]);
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

  it("shows a tool Core reported only as a result (Codex), with its name, args and output", () => {
    reset();
    const rows = [row({ kind: "tool_result", call_id: "c9", name: "shell", args: { cmd: "ls" }, ok: true, output: "a.txt" })];
    const [t] = threadItems(rows, { detail: "detailed" });
    expect(t).toMatchObject({ type: "tool", name: "shell", args: { cmd: "ls" }, output: "a.txt", ok: true });
  });

  it("gives a tool row its args and output as text, the output capped at 12k with the full text kept", () => {
    reset();
    const long = "z".repeat(MAX_SHOWN + 10);
    const rows = [
      row({ kind: "tool_call", call_id: "c1", name: "read_file", args: { path: "a.txt" } }),
      row({ kind: "tool_result", call_id: "c1", ok: true, output: long }),
      row({ kind: "tool_call", call_id: "c2", name: "list", args: {} }),
      row({ kind: "tool_result", call_id: "c2", ok: true, result: { files: ["a"] } }),
    ];
    const [a, b] = threadItems(rows, { detail: "detailed" });
    expect(a).toMatchObject({ type: "tool", argsText: '{"path":"a.txt"}', truncated: true, outputFull: long });
    expect(a?.type === "tool" && a.outputText).toHaveLength(MAX_SHOWN);
    expect(b).toMatchObject({ type: "tool", outputText: '{\n  "files": [\n    "a"\n  ]\n}', truncated: false });
  });

  it("counts live thinking on this app's clock: from when the first chunk was heard, whatever Core's clock says", () => {
    reset();
    const ahead = 3_600_000;
    const live: Row[] = [{ seq: 0, ts: 10_000 + ahead, at: 10_000, ev: { kind: "thinking", text: "hm" } }];
    const [t] = threadItems(live, { detail: "simple" });
    expect(t).toMatchObject({ type: "thinking", start: 10_000 + ahead, startAt: 10_000 });
    // A row from a page has no receipt time: it is mapped through the skew a live row shows.
    const mixed: Row[] = [
      { seq: 0, ts: 5_000 + ahead, ev: { kind: "thinking", text: "a" } },
      { seq: 1, ts: 9_000 + ahead, at: 9_000, ev: { kind: "thinking", text: "b" } },
    ];
    expect(threadItems(mixed, { detail: "simple" })[0]).toMatchObject({ startAt: 5_000 });
  });

  it("knows when the last thinking chunk came, so a block that stopped counting freezes on Core's own times", () => {
    reset();
    const rows = [row({ kind: "thinking", text: "a" }, 2_000), row({ kind: "thinking", text: "b" }, 6_000)];
    const [t] = threadItems(rows, { detail: "simple" });
    expect(t).toMatchObject({ type: "thinking", start: 2_000, last: 6_000, end: undefined });
  });

  it("shows only usage with token counts, one per turn (Codex reports on every update; rate limits are not shown)", () => {
    reset();
    const rows = [
      row({ kind: "turn_started" }),
      row({ kind: "usage", rate_limit: { remaining: 3 } }),
      row({ kind: "usage", input_tokens: 10, output_tokens: 1 }),
      row({ kind: "usage", input_tokens: 40, output_tokens: 9 }),
      row({ kind: "final" }),
      row({ kind: "turn_started" }),
      row({ kind: "usage", input_tokens: 5, output_tokens: 2 }),
    ];
    const usage = threadItems(rows, { detail: "detailed" }).filter((i) => i.type === "usage");
    expect(usage).toMatchObject([{ input: 40, output: 9 }, { input: 5, output: 2 }]);
  });

  it("keeps the reply that was streaming when the turn was stopped, before the Stopped marker", () => {
    reset();
    const rows = [row({ kind: "message", role: "user", text: "notes?" }), row({ kind: "turn_started" }), row({ kind: "final", cancelled: true })];
    const items = threadItems(rows, { detail: "simple", partials: { 2: "Here are the notes for 0.5" } });
    expect(items.map((i) => i.type)).toEqual(["message", "message", "stopped"]);
    expect(items[1]).toMatchObject({ type: "message", role: "assistant", text: "Here are the notes for 0.5", full: "Here are the notes for 0.5", partial: true });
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

describe("heldAfter (S05: a message sent mid-turn waits for the running turn)", () => {
  const turn = (...evs: Record<string, unknown>[]) => { reset(); return evs.map((ev) => row(ev)); };
  const user = (text: string) => ({ kind: "message", role: "user", text });

  it("is the running turn's start: user rows after it are held until the next turn starts", () => {
    const rows = turn(user("go"), { kind: "turn_started" }, user("and this"));
    expect(heldAfter(rows, true)).toBe(1);
  });

  it("is undefined once the turn has ended, when nothing runs, or before any turn started", () => {
    expect(heldAfter(turn(user("go"), { kind: "turn_started" }, user("and this"), { kind: "final" }), true)).toBeUndefined();
    expect(heldAfter(turn(user("go"), { kind: "turn_started" }, user("and this")), false)).toBeUndefined();
    expect(heldAfter(turn(user("go")), true)).toBeUndefined();
  });

  it("moves to the next turn's start once Core starts the turn that reads the held message", () => {
    const rows = turn(user("go"), { kind: "turn_started" }, user("and this"), { kind: "final" }, { kind: "turn_started" });
    expect(heldAfter(rows, true)).toBe(4);
  });
});

describe("the model chip", () => {
  it("shows the session's model when Core's usage carries none (what every brain sends today)", () => {
    reset();
    expect(runningModel([row({ kind: "usage", input_tokens: 10, output_tokens: 2 })], "big-model")).toEqual({ model: "big-model", instead: undefined });
  });

  // Waits on a Core gap (PLAN S04 Outcome): no brain stamps the served model on usage yet. When
  // Core does, the chip says what really ran.
  it("says Running X instead of Y once Core stamps the served model on usage", () => {
    reset();
    expect(runningModel([row({ kind: "usage", model: "small-model", input_tokens: 1 })], "big-model")).toEqual({ model: "small-model", instead: "big-model" });
  });
});

describe("usage numbers", () => {
  it("reads as short numbers", () => {
    expect(pages.chat.usage(18_234, 912)).toBe("18.2k in · 912 out");
    expect(pages.chat.usage(1_250_000, 0)).toBe("1.3M in · 0 out");
  });
});
