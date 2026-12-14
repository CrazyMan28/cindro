/**
 * A tiny tool server for the P03 live test: newline-delimited JSON-RPC over stdio with one tool,
 * `echo`. Core runs it as `node --experimental-strip-types echo-tools.ts`.
 */
import { createInterface } from "node:readline";

interface Request {
  id?: number | string;
  method?: string;
  params?: { protocolVersion?: string; arguments?: { text?: unknown } };
}

const send = (msg: object) => {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
};
const TOOLS = [
  {
    name: "echo",
    description: "Says back what it was given.",
    inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
  },
];

function answer(req: Request): object {
  switch (req.method) {
    case "initialize":
      return { protocolVersion: req.params?.protocolVersion ?? "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "echo-tools", version: "1.0.0" } };
    case "tools/list":
      return { tools: TOOLS };
    case "tools/call": {
      const text = req.params?.arguments?.text;
      return { content: [{ type: "text", text: typeof text === "string" ? text : "" }] };
    }
    default:
      return {};
  }
}

createInterface({ input: process.stdin }).on("line", (line: string) => {
  let req: Request;
  try {
    req = JSON.parse(line) as Request;
  } catch {
    return;
  }
  if (req.id === undefined) return; // a notification
  const known = ["initialize", "tools/list", "tools/call", "ping"];
  if (!req.method || !known.includes(req.method)) {
    send({ jsonrpc: "2.0", id: req.id, error: { code: -32601, message: "Method not found" } });
    return;
  }
  send({ jsonrpc: "2.0", id: req.id, result: answer(req) });
});
