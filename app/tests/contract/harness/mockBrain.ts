/**
 * The mock brain (F07): an OpenAI-compatible `/v1/chat/completions` server on loopback that
 * streams scripted steps. jarvisd's ApiBrain reaches it through JARVIS_API_BASE_URL (Core's
 * loopback-only test hook), so live tests drive real turns — tool calls, approvals,
 * questions — with no model provider and no key.
 *
 * Steps play in order. A request the next step's `when` doesn't match (Core's own wake-ups,
 * a tool result the script ignores) gets an empty `stop` and leaves the step waiting. A `when`
 * that throws gets the same empty answer, and drained() reports the error. Requests with
 * `stream: false` get one JSON `chat.completion` instead of SSE.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface ChatMessage {
  role: string;
  content?: unknown;
  tool_calls?: unknown[];
}

export interface ChatRequest {
  path: string;
  body: { model?: string; stream?: boolean; messages?: ChatMessage[]; tools?: { function?: { name?: string } }[] };
  /** The text of the last `user` message (string or text parts). */
  lastUserText(): string;
  /** The text of the last message when it is a tool result, else "". */
  lastToolText(): string;
  toolNames(): string[];
}

export interface ToolCall {
  name: string;
  args: Record<string, unknown>;
}

export interface MockStep {
  when?: (r: ChatRequest) => boolean;
  /** Words to stream. */
  say?: string;
  /** Tool calls to stream (after the words). */
  call?: ToolCall[];
  /** Waits this long before each streamed piece, so a test can cut a turn mid-stream (F06). */
  delayMs?: number;
}

export interface MockBrain {
  /** `http://127.0.0.1:<port>/v1`, for JARVIS_API_BASE_URL. */
  baseUrl: string;
  requests: ChatRequest[];
  /** Steps not played yet. */
  remaining(): number;
  /** Errors a step's `when` threw (each request still got an answer). */
  errors: Error[];
  /**
   * Resolves once every step has played; rejects after `ms` naming what is still waiting, and
   * at once when a `when` threw.
   */
  drained(ms: number): Promise<void>;
  close(): Promise<void>;
}

const textOf = (content: unknown): string => {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((p) => (p && typeof p === "object" && "text" in p ? String((p as { text: unknown }).text) : ""))
      .join("");
  }
  return "";
};

function request(path: string, body: ChatRequest["body"]): ChatRequest {
  const messages = body.messages ?? [];
  return {
    path,
    body,
    lastUserText: () => textOf([...messages].reverse().find((m) => m.role === "user")?.content),
    lastToolText: () => {
      const last = messages.at(-1);
      return last?.role === "tool" ? textOf(last.content) : "";
    },
    toolNames: () => (body.tools ?? []).map((t) => t.function?.name ?? ""),
  };
}

/** Splits `s` into pieces of about `n` characters (at least one piece). */
const pieces = (s: string, n: number) => {
  const out: string[] = [];
  for (let i = 0; i < s.length; i += n) out.push(s.slice(i, i + n));
  return out.length ? out : [""];
};

const chunk = (delta: Record<string, unknown>, finish: string | null) =>
  `data: ${JSON.stringify({ id: "mock", object: "chat.completion.chunk", model: "mock-model", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;

/** The tool calls of a step, each with an id unique within its brain. */
const withIds = (calls: ToolCall[], nextId: () => string) => calls.map((c) => ({ ...c, id: nextId(), args: JSON.stringify(c.args) }));

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function stream(res: ServerResponse, step: MockStep | undefined, nextId: () => string) {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  const say = step?.say ?? "";
  const delay = step?.delayMs ?? 0;
  if (say) {
    for (const p of pieces(say, 6)) {
      if (delay > 0) await pause(delay);
      if (res.destroyed) return;
      res.write(chunk({ role: "assistant", content: p }, null));
    }
  }
  const calls = withIds(step?.call ?? [], nextId);
  calls.forEach((c, index) => {
    const half = Math.ceil(c.args.length / 2);
    res.write(chunk({ tool_calls: [{ index, id: c.id, type: "function", function: { name: c.name, arguments: "" } }] }, null));
    res.write(chunk({ tool_calls: [{ index, function: { arguments: c.args.slice(0, half) } }] }, null));
    res.write(chunk({ tool_calls: [{ index, function: { arguments: c.args.slice(half) } }] }, null));
  });
  res.write(chunk({}, calls.length ? "tool_calls" : "stop"));
  res.end("data: [DONE]\n\n");
}

/** The same step as one non-streaming `chat.completion`. */
function whole(res: ServerResponse, step: MockStep | undefined, nextId: () => string) {
  const calls = withIds(step?.call ?? [], nextId);
  const message: Record<string, unknown> = { role: "assistant", content: step?.say ?? "" };
  if (calls.length) message.tool_calls = calls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: c.args } }));
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({
    id: "mock",
    object: "chat.completion",
    model: "mock-model",
    choices: [{ index: 0, message, finish_reason: calls.length ? "tool_calls" : "stop" }],
  }));
}

const readBody = (req: IncomingMessage) =>
  new Promise<string>((ok, fail) => {
    const parts: Buffer[] = [];
    req.on("data", (b: Buffer) => parts.push(b));
    req.on("end", () => { ok(Buffer.concat(parts).toString("utf8")); });
    req.on("error", fail);
  });

export async function startMockBrain(steps: MockStep[]): Promise<MockBrain> {
  const script = [...steps];
  const requests: ChatRequest[] = [];
  const errors: Error[] = [];
  const waiters = new Set<() => void>();
  let callSeq = 0;
  const nextId = () => `call_mock_${String(++callSeq)}`;
  const wake = () => {
    for (const w of [...waiters]) w();
  };
  const server = createServer((req, res) => {
    void (async () => {
      if (req.method !== "POST" || req.url !== "/v1/chat/completions") {
        res.writeHead(404).end();
        return;
      }
      let body: ChatRequest["body"];
      try {
        body = JSON.parse(await readBody(req)) as ChatRequest["body"];
      } catch {
        res.writeHead(400).end();
        return;
      }
      const r = request(req.url, body);
      requests.push(r);
      const next = script[0];
      let matches = false;
      try {
        matches = !!next && (!next.when || next.when(r));
      } catch (e) {
        errors.push(e instanceof Error ? e : new Error(String(e)));
      }
      const play = matches ? script.shift() : undefined;
      if (body.stream === false) whole(res, play, nextId);
      else await stream(res, play, nextId);
      if (!script.length || errors.length) wake();
    })().catch((e: unknown) => {
      errors.push(e instanceof Error ? e : new Error(String(e)));
      if (!res.headersSent) res.writeHead(500);
      res.end();
      wake();
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", () => { ok(); }));
  const { port } = server.address() as AddressInfo;
  const failure = () => new Error(`the mock brain's script threw: ${errors.map((e) => e.message).join("; ")}`);
  return {
    baseUrl: `http://127.0.0.1:${String(port)}/v1`,
    requests,
    errors,
    remaining: () => script.length,
    drained: (ms) =>
      new Promise<void>((ok, fail) => {
        const settle = () => {
          if (errors.length) fail(failure());
          else if (!script.length) ok();
          else return false;
          return true;
        };
        if (settle()) return;
        const done = () => {
          if (!settle()) return;
          clearTimeout(t);
          waiters.delete(done);
        };
        const t = setTimeout(() => {
          waiters.delete(done);
          const what = script.map((s) => s.call?.map((c) => c.name).join("+") ?? `say "${(s.say ?? "").slice(0, 30)}"`);
          fail(new Error(`${String(script.length)} scripted step(s) never played: ${what.join(", ")} (after ${String(requests.length)} requests)`));
        }, ms);
        waiters.add(done);
      }),
    close: () =>
      new Promise<void>((ok) => {
        server.closeAllConnections();
        server.close(() => { ok(); });
      }),
  };
}
