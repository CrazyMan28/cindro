/** L02 the Code stage's pure parts (PLAN L02 build notes). */
import { describe, expect, it } from "vitest";
import { CoreError } from "../protocol/contractA/errors";
import { cliJob, cliSteps } from "../../tests/unit/harness/codeCore";
import { cleanText, codeRefusal, codingJobs, folderName, jobStateWord, saidArrived, termLines } from "./code";

describe("cleanText", () => {
  it("strips every control character but newline and tab", () => {
    expect(cleanText("a\x1b[31mred\x1b]0;title\x07\tb\r\nc\x00\x7f")).toBe("a[31mred]0;title\tb\nc");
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

describe("saidArrived", () => {
  it("what you said has arrived once a user step carries it", () => {
    expect(saidArrived("try the other fix", cliSteps())).toBe(true);
    expect(saidArrived("something else", cliSteps())).toBe(false);
  });
});

describe("codeRefusal", () => {
  it("words a refusal by code, never Core's", () => {
    expect(codeRefusal(new CoreError("ended", "SECRET"), "Claude Code")).toBe("This session has finished.");
    expect(codeRefusal(new CoreError("bad_request", "SECRET"), "Claude Code")).toBe("Claude Code can't take that message.");
    expect(codeRefusal(new CoreError("not_found", "SECRET"), "Claude Code")).toBe("This session is gone.");
    expect(codeRefusal(new CoreError("weird", "SECRET"), "Claude Code")).toBe("That didn't work. Try again.");
  });
});
