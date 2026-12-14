/** L02 the Code stage's pure parts (PLAN L02 build notes). */
import { describe, expect, it } from "vitest";
import { CoreError } from "../protocol/contractA/errors";
import { cliJob, cliSteps } from "../../tests/unit/harness/codeCore";
import { cleanText, codeRefusal, codingJobs, folderName, jobStateWord, pendingSaid, termLines, termRows, wrapLine } from "./code";

describe("cleanText", () => {
  it("strips every control character but newline and tab", () => {
    expect(cleanText("a\x1b[31mred\x1b]0;title\x07\tb\r\nc\x00\x7f")).toBe("a[31mred]0;title\tb\nc");
  });

  it("strips C1 controls too (8-bit CSI, OSC, DCS, SOS/PM/APC, NEL), so nothing reaches xterm as an escape", () => {
    expect(cleanText("a\u009b2J\u009d8;;https://evil.example\u009cclick\u0090q\u0098\u009e\u009f\u0085z")).toBe("a2J8;;https://evil.exampleclickqz");
  });

  it("strips bidi overrides and isolates, and makes line separators newlines", () => {
    expect(cleanText("ok\u202Eevil\u202C \u202A\u202B\u202D\u2066x\u2067\u2068\u2069\u200E\u200F\u061C\uFFF9a\uFFFAb\uFFFB")).toBe("okevil xab");
    expect(cleanText("b\u2028c\u2029d")).toBe("b\nc\nd");
  });

  it("keeps ordinary text, emoji joins and non-Latin scripts", () => {
    expect(cleanText("caf\u00e9 \u{1F468}\u200D\u{1F4BB} \u0634\u0643\u0631\u0627 \u65e5\u672c")).toBe("caf\u00e9 \u{1F468}\u200D\u{1F4BB} \u0634\u0643\u0631\u0627 \u65e5\u672c");
  });
});

describe("folderName", () => {
  it("is the last part of a path, on any system", () => {
    expect(folderName("/home/sam/SECRET/cindro")).toBe("cindro");
    expect(folderName("/home/sam/SECRET/cindro/")).toBe("cindro");
    expect(folderName("C:\\Users\\sam\\repo")).toBe("repo");
    expect(folderName("")).toBe("");
    expect(folderName(undefined)).toBe("");
  });
});

describe("codingJobs", () => {
  it("the bot's coding sessions are its chat's jobs with an agent, active first, then newest", () => {
    const jobs = [
      cliJob({ id: "old", active: false, state: "done", created: 1 }),
      cliJob({ id: "new", active: false, state: "done", created: 5 }),
      cliJob({ id: "live", active: true, created: 2 }),
      cliJob({ id: "other-bot", session_id: "s_exec" }),
      { id: "plain", session_id: "s_forge", title: "Tidy", state: "running", active: true, created: 9 },
    ];
    expect(codingJobs(jobs, "s_forge").map((j) => j.id)).toEqual(["live", "new", "old"]);
    expect(codingJobs(jobs, undefined)).toEqual([]);
  });
});

describe("termLines", () => {
  it("makes lines from the steps: the agent's words, what you said, and each tool with its output", () => {
    expect(termLines(cliSteps(), false)).toEqual([
      "I'll run the tests first.",
      "Then fix what fails.",
      "▸ Running tests",
      "  12 passed",
      "  1 failed",
      "› try the other fix",
    ]);
  });

  it("a step's input (commands, paths) only in Detailed", () => {
    expect(termLines(cliSteps(), true)).toContain("  $ npm test --SECRET-ARG");
    expect(termLines(cliSteps(), false).join("\n")).not.toContain("SECRET");
  });

  it("keeps seq order and cleans every line", () => {
    const steps = [...cliSteps()].reverse();
    steps.push({ seq: 9, tool: "message", status: "x", output: "bad\x1b[2Jline" });
    const lines = termLines(steps, false);
    expect(lines[0]).toBe("I'll run the tests first.");
    expect(lines.at(-1)).toBe("bad[2Jline");
  });

  it("cleans C1 and bidi out of a tool's status, output and input", () => {
    const lines = termLines([{ seq: 1, tool: "Bash", status: "Run\u009b2J\u202Eing", args: { command: "ls\u009d8;;x" }, output: "out\u009b1;1Hput" }], true);
    expect(lines).toEqual(["▸ Run2Jing", "  $ ls8;;x", "  out1;1Hput"]);
    expect(lines.join("")).not.toMatch(/[\u0080-\u009f\u202a-\u202e]/);
  });
});

describe("termRows", () => {
  it("keys each line by its step and place in it, so a sliding window keeps the keys", () => {
    const rows = termRows(cliSteps(), false);
    expect(rows.map((r) => r.key)).toEqual(["1:0", "1:1", "2:0", "2:1", "2:2", "3:0"]);
    expect(rows.map((r) => r.tone)).toEqual(["say", "say", "tool", "out", "out", "you"]);
    expect(termRows(cliSteps().slice(1), false).map((r) => r.key)).toEqual(["2:0", "2:1", "2:2", "3:0"]);
  });
});

describe("wrapLine", () => {
  it("wraps at a space before the width, keeping the indent; never cuts a word that fits", () => {
    expect(wrapLine("Switching to fake timers now", 12)).toEqual(["Switching to", "fake timers", "now"]);
    expect(wrapLine("  12 passed and 1 failed", 12)).toEqual(["  12 passed", "  and 1", "  failed"]);
    expect(wrapLine("short", 80)).toEqual(["short"]);
    expect(wrapLine("abcdefghijklmnop", 8)).toEqual(["abcdefgh", "ijklmnop"]);
  });
});

describe("jobStateWord", () => {
  it("says the state in words", () => {
    expect(jobStateWord("running")).toBe("Working");
    expect(jobStateWord("needs_input")).toBe("Waiting for you");
    expect(jobStateWord("done")).toBe("Finished");
    expect(jobStateWord("cancelled")).toBe("Stopped");
    expect(jobStateWord("failed")).toBe("Didn't finish");
    expect(jobStateWord("queued")).toBe("Waiting to start");
  });
});

describe("pendingSaid", () => {
  const said = (key: number, text: string, after: number) => ({ key, text, after, late: false });
  const user = (seq: number, text: string) => ({ seq, tool: "user", status: text.split("\n")[0] ?? "", output: text });

  it("what you said has arrived once a newer user step carries it", () => {
    expect(pendingSaid([said(1, "try the other fix", 2)], cliSteps())).toEqual([]);
    expect(pendingSaid([said(1, "something else", 2)], cliSteps()).map((s) => s.key)).toEqual([1]);
  });

  it("a step from before you sent it doesn't count", () => {
    expect(pendingSaid([said(1, "try the other fix", 3)], cliSteps()).map((s) => s.key)).toEqual([1]);
  });

  it("each step answers one message: the same words twice need two steps", () => {
    const two = [said(1, "yes", 3), said(2, "yes", 3)];
    expect(pendingSaid(two, [...cliSteps(), user(4, "yes")]).map((s) => s.key)).toEqual([2]);
    expect(pendingSaid(two, [...cliSteps(), user(4, "yes"), user(5, "yes")])).toEqual([]);
  });

  it("a long message Core cut to 4096 characters still arrives", () => {
    const long = "x".repeat(5000);
    expect(pendingSaid([said(1, long, 3)], [...cliSteps(), user(4, `${"x".repeat(4096)}\n… [truncated 904 chars]`)])).toEqual([]);
  });
});

describe("codeRefusal", () => {
  it("words a refusal by code, never Core's", () => {
    expect(codeRefusal(new CoreError("ended", "SECRET"), "Claude Code")).toBe("This task has finished.");
    expect(codeRefusal(new CoreError("bad_request", "SECRET"), "Claude Code")).toBe("Claude Code can't take that message.");
    expect(codeRefusal(new CoreError("not_found", "SECRET"), "Claude Code")).toBe("This task is gone.");
    expect(codeRefusal(new CoreError("weird", "SECRET"), "Claude Code")).toBe("That didn't work. Try again.");
  });
});
