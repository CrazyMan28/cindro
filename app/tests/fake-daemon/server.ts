/**
 * The cassette daemon (F07): plays a cassette to whoever connects to `/control/ws`, byte for
 * byte. Each frame the client sends must match the next recorded one (the method and params,
 * ignoring `request_id`); Core's frames that followed it are sent back verbatim. A client that
 * strays is closed with 1011 and reported, never answered with made-up data.
 *
 * CLI (for e2e and manual runs): bun tests/fake-daemon/server.ts --cassette <name.json> [--port N]
 */
import type { AddressInfo } from "node:net";
import WebSocket, { WebSocketServer } from "ws";
import { rawText } from "../contract/text";
import { readCassette, redactFrame, type Cassette } from "./cassette";

export interface CassetteDaemon {
  url: string;
  mismatches(): string[];
  close(): Promise<void>;
}

/** What has to match: the frame without its request_id (a fresh one per run). */
function shape(text: string): string {
  try {
    const f = JSON.parse(redactFrame(text, [])) as { params?: Record<string, unknown> };
    if (f.params && typeof f.params === "object") delete f.params.request_id;
    return JSON.stringify(f);
  } catch {
    return text;
  }
}

export async function startCassetteDaemon(cassette: Cassette, opts: { port?: number } = {}): Promise<CassetteDaemon> {
  const mismatches: string[] = [];
  const wss = new WebSocketServer({ host: "127.0.0.1", port: opts.port ?? 0 });
  await new Promise<void>((r) => wss.once("listening", () => { r(); }));
  const frames = cassette.frames;

  wss.on("connection", (ws, req) => {
    if (new URL(req.url ?? "/", "ws://x").pathname !== "/control/ws") {
      ws.close(1008, "unauthorized");
      return;
    }
    let i = 0;
    const flush = () => {
      while (i < frames.length && frames[i]?.dir === "recv") {
        const f = frames[i++];
        if (f && ws.readyState === WebSocket.OPEN) ws.send(f.text);
      }
    };
    flush();
    ws.on("message", (raw) => {
      const got = rawText(raw);
      const want = frames[i];
      if (!want || want.dir !== "send" || shape(got) !== shape(want.text)) {
        mismatches.push(`frame ${String(i)}: expected ${want ? want.text.slice(0, 200) : "nothing more"}, got ${got.slice(0, 200)}`);
        ws.close(1011, "not in the cassette");
        return;
      }
      i++;
      flush();
    });
  });

  const { port } = wss.address() as AddressInfo;
  return {
    url: `ws://127.0.0.1:${String(port)}/control/ws`,
    mismatches: () => [...mismatches],
    close: () =>
      new Promise<void>((r) => {
        for (const c of wss.clients) c.terminate();
        wss.close(() => { r(); });
      }),
  };
}

if ((import.meta as { main?: boolean }).main) {
  const arg = (k: string) => {
    const i = process.argv.indexOf(k);
    return i > 0 ? process.argv[i + 1] : undefined;
  };
  const name = arg("--cassette");
  if (!name) {
    console.error("usage: bun tests/fake-daemon/server.ts --cassette <name.json> [--port N]");
    process.exit(64);
  }
  const d = await startCassetteDaemon(readCassette(name), { port: Number(arg("--port") ?? 0) });
  console.log(d.url);
}
