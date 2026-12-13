/**
 * The cassette daemon (F07): plays a cassette to whoever connects to `/control/ws`. Each frame
 * the client sends must match a recorded request (the method and params, ignoring the frame id
 * and `request_id`; F06 lets independent requests come in another order); Core's frames are sent
 * back as recorded, replies re-addressed to the client's id. So it is order-tolerant and rewrites
 * ids: not a byte-for-byte replay. A client that sends something the cassette never saw is closed
 * with 1011 and reported, never answered with made-up data, and so is one whose replies stall
 * (a reply waiting on an earlier recorded request that does not come within `stallMs`).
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

/** What has to match: the method and params, without the frame id or request_id (fresh per run). */
function shape(text: string): string {
  try {
    const f = JSON.parse(redactFrame(text, [])) as { id?: unknown; params?: Record<string, unknown> };
    delete f.id;
    if (f.params && typeof f.params === "object") delete f.params.request_id;
    return JSON.stringify(f);
  } catch {
    return text;
  }
}

const idOf = (text: string): number | undefined => {
  try {
    const id = (JSON.parse(text) as { id?: unknown }).id;
    return typeof id === "number" ? id : undefined;
  } catch {
    return undefined;
  }
};

/** A recorded reply, re-addressed to the id the client used for the same request. */
function withId(text: string, id: number): string {
  const f = JSON.parse(text) as Record<string, unknown>;
  return JSON.stringify({ ...f, id });
}

export interface CassetteDaemonOpts {
  port?: number;
  /** How long a recorded reply may wait on an earlier request that has not come. */
  stallMs?: number;
}

export async function startCassetteDaemon(cassette: Cassette, opts: CassetteDaemonOpts = {}): Promise<CassetteDaemon> {
  const mismatches: string[] = [];
  const wss = new WebSocketServer({ host: "127.0.0.1", port: opts.port ?? 0 });
  await new Promise<void>((r) => wss.once("listening", () => { r(); }));
  const frames = cassette.frames;
  const stallMs = opts.stallMs ?? 2000;

  wss.on("connection", (ws, req) => {
    if (new URL(req.url ?? "/", "ws://x").pathname !== "/control/ws") {
      ws.close(1008, "unauthorized");
      return;
    }
    // Requests may come in another order than recorded (a link's resume runs beside the
    // caller's calls): each one matches the first unused recorded request of the same shape.
    // Core's frames play in recorded order; a reply waits until its request has come, and
    // goes out with the client's id.
    const used = new Set<number>();
    const clientId = new Map<number, number>();
    let i = 0;
    let stall: ReturnType<typeof setTimeout> | undefined;
    /** A request has come whose reply waits behind frame i: if i does not move, say so. */
    const watchStall = () => {
      clearTimeout(stall);
      stall = undefined;
      const waiting = [...used].some((k) => k > i);
      if (!waiting || i >= frames.length) return;
      const at = i;
      stall = setTimeout(() => {
        if (i !== at || ws.readyState !== WebSocket.OPEN) return;
        mismatches.push(`stalled at frame ${String(at)}: waiting for ${(frames[at]?.text ?? "").slice(0, 200)}`);
        ws.close(1011, "cassette stalled");
      }, stallMs);
    };
    ws.on("close", () => { clearTimeout(stall); });
    const flush = () => {
      while (i < frames.length) {
        const f = frames[i];
        if (!f) break;
        if (f.dir === "send") {
          if (!used.has(i)) break;
          i++;
          continue;
        }
        const rid = idOf(f.text);
        if (rid !== undefined && rid !== 0) {
          const cid = clientId.get(rid);
          if (cid === undefined) break;
          if (ws.readyState === WebSocket.OPEN) ws.send(withId(f.text, cid));
        } else if (ws.readyState === WebSocket.OPEN) {
          ws.send(f.text);
        }
        i++;
      }
    };
    flush();
    ws.on("message", (raw) => {
      const got = rawText(raw);
      const want = shape(got);
      const at = frames.findIndex((f, k) => k >= i && f.dir === "send" && !used.has(k) && shape(f.text) === want);
      const cid = idOf(got);
      const rid = at >= 0 ? idOf(frames[at]?.text ?? "") : undefined;
      if (at < 0 || cid === undefined || rid === undefined) {
        mismatches.push(`expected one of the recorded requests, got ${got.slice(0, 200)}`);
        ws.close(1011, "not in the cassette");
        return;
      }
      used.add(at);
      clientId.set(rid, cid);
      flush();
      watchStall();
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
