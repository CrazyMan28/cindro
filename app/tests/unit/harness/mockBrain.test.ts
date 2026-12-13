/**
 * F07: the mock brain is an OpenAI-compatible model server that Core's ApiBrain talks to
 * through JARVIS_API_BASE_URL. It streams scripted steps: words, tool calls, or both.
 */
import { afterEach, describe, expect, it } from "vitest";
import { startMockBrain, type MockBrain } from "../../contract/harness/mockBrain";

let brain: MockBrain | undefined;
afterEach(async () => {
  await brain?.close();
  brain = undefined;
});

interface Chunk {
  choices: { index: number; delta: { content?: string; tool_calls?: ToolDelta[] }; finish_reason: string | null }[];
}
interface ToolDelta {
  index: number;
  id?: string;
  type?: string;
  function: { name?: string; arguments: string };
}

const ask = (b: MockBrain, body: Record<string, unknown>) =>
  fetch(`${b.baseUrl}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model: "mock-model", stream: true, ...body }),
  });

/** Reads an SSE stream into its JSON chunks; checks it ends with [DONE]. */
async function chunks(res: Response): Promise<Chunk[]> {
  const text = await res.text();
  const lines = text.split("\n\n").filter((l) => l.startsWith("data: "));
  expect(lines.at(-1)).toBe("data: [DONE]");
  return lines.slice(0, -1).map((l) => JSON.parse(l.slice(6)) as Chunk);
}

const user = (text: string) => ({ messages: [{ role: "system", content: "sys" }, { role: "user", content: text }] });

describe("mock brain", () => {
  it("serves an OpenAI-compatible base URL on loopback", async () => {
    brain = await startMockBrain([]);
    expect(brain.baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/v1$/);
  });

  it("streams words in small deltas and ends with stop", async () => {
    brain = await startMockBrain([{ say: "Hello from the scripted model" }]);
    const res = await ask(brain, user("hi"));
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const cs = await chunks(res);
    expect(cs.length).toBeGreaterThan(2);
    expect(cs.map((c) => c.choices[0]?.delta.content ?? "").join("")).toBe("Hello from the scripted model");
    expect(cs.at(-1)?.choices[0]?.finish_reason).toBe("stop");
  });

  it("streams tool calls in fragments that put back together, then finish_reason tool_calls", async () => {
    brain = await startMockBrain([
      { call: [{ name: "ask_user", args: { question: "Which day?", options: ["Today", "Tomorrow"] } }, { name: "notes_read", args: {} }] },
    ]);
    const cs = await chunks(await ask(brain, user("go")));
    const calls = new Map<number, { id: string; name: string; args: string }>();
    for (const c of cs) {
      for (const t of c.choices[0]?.delta.tool_calls ?? []) {
        const cur = calls.get(t.index) ?? { id: "", name: "", args: "" };
        calls.set(t.index, { id: t.id ?? cur.id, name: t.function.name ?? cur.name, args: cur.args + t.function.arguments });
      }
    }
    const got = [...calls.values()];
    expect(got.map((c) => c.name)).toEqual(["ask_user", "notes_read"]);
    expect(JSON.parse(got[0]?.args ?? "")).toEqual({ question: "Which day?", options: ["Today", "Tomorrow"] });
    expect(new Set(got.map((c) => c.id)).size).toBe(2);
    expect(cs.filter((c) => (c.choices[0]?.delta.tool_calls?.length ?? 0) > 0).length).toBeGreaterThan(2);
    expect(cs.at(-1)?.choices[0]?.finish_reason).toBe("tool_calls");
  });

  it("plays steps in order; a request a step's `when` doesn't match gets an empty stop and keeps the step", async () => {
    brain = await startMockBrain([
      { when: (r) => r.lastUserText().includes("START"), say: "first" },
      { say: "second" },
    ]);
    const idle = await chunks(await ask(brain, user("[clock] it is noon")));
    expect(idle.map((c) => c.choices[0]?.delta.content ?? "").join("")).toBe("");
    expect(idle.at(-1)?.choices[0]?.finish_reason).toBe("stop");
    expect(brain.remaining()).toBe(2);
    const a = await chunks(await ask(brain, user("START please")));
    expect(a.map((c) => c.choices[0]?.delta.content ?? "").join("")).toBe("first");
    const b = await chunks(await ask(brain, user("anything")));
    expect(b.map((c) => c.choices[0]?.delta.content ?? "").join("")).toBe("second");
    expect(brain.remaining()).toBe(0);
  });

  it("records every request with its tools, and lets a test wait for the script to finish", async () => {
    brain = await startMockBrain([{ say: "ok" }]);
    const done = brain.drained(2000);
    await (await ask(brain, { ...user("hi"), tools: [{ type: "function", function: { name: "send_message", parameters: {} } }] })).text();
    await expect(done).resolves.toBeUndefined();
    expect(brain.requests).toHaveLength(1);
    expect(brain.requests[0]?.toolNames()).toEqual(["send_message"]);
    expect(brain.requests[0]?.lastUserText()).toBe("hi");
  });

  it("drained() rejects with what is still waiting when the script doesn't finish", async () => {
    brain = await startMockBrain([{ say: "never asked" }]);
    await expect(brain.drained(50)).rejects.toThrow(/1 scripted step/);
  });

  it("answers 404 for anything but /v1/chat/completions", async () => {
    brain = await startMockBrain([]);
    const res = await fetch(`${brain.baseUrl}/models`);
    expect(res.status).toBe(404);
  });
});

describe("mock brain pacing (F06)", () => {
  it("a step with delayMs spreads its chunks out, so a test can cut a turn mid-stream", async () => {
    const { startMockBrain } = await import("../../contract/harness/mockBrain");
    const brain = await startMockBrain([{ say: "one two three four five six", delayMs: 40 }]);
    try {
      const t0 = Date.now();
      const res = await fetch(`${brain.baseUrl}/chat/completions`, { method: "POST", body: JSON.stringify({ messages: [] }) });
      await res.text();
      expect(Date.now() - t0).toBeGreaterThanOrEqual(4 * 40);
    } finally {
      await brain.close();
    }
  });
});
