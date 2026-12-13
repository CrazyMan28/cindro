/**
 * The cassette daemon (F07): plays a cassette to whoever connects to `/control/ws`.
 *
 * Each connection starts over: the k-th connection plays the k-th recorded one (the last one
 * again once they run out). A frame the client sends is matched by its method and params,
 * ignoring its `id` and `params.request_id`, against the recorded calls not yet played (one
 * queue per method and params, so calls may come in any order). Core's frames that followed
 * the recorded call are sent back, with a reply's id set to the client's own; a client that
 * sends the same frames as the recording gets them byte for byte. A frame the cassette has no
 * call left for is closed with 1011 and reported, never answered with made-up data.
 *
 * CLI (for e2e and manual runs): bun tests/fake-daemon/server.ts --cassette <name.json> [--port N]
 */
import type { AddressInfo } from "node:net";
import WebSocket, { WebSocketServer } from "ws";
import { rawText } from "../contract/text";
import { readCassette, Redactor, type Cassette, type Frame } from "./cassette";

export interface CassetteDaemon {
  url: string;
  mismatches(): string[];
  close(): Promise<void>;
}

type Parsed = Record<string, unknown> & { id?: unknown; method?: unknown; params?: unknown };

const parse = (text: string): Parsed | undefined => {
  try {
    const v = JSON.parse(text) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Parsed) : undefined;
  } catch {
    return undefined;
  }
};

/** What has to match: the method and the params without request_id (fresh each run). */
function keyOf(text: string): string {
  const f = parse(text);
  if (!f) return text;
  const params = f.params && typeof f.params === "object" ? { ...(f.params as Record<string, unknown>) } : f.params;
  if (params && typeof params === "object") delete (params as Record<string, unknown>).request_id;
  return JSON.stringify({ method: f.method, params });
}

/** A reply (not an event): it carries the id of the call it answers. */
const replyId = (f: Parsed | undefined) => (f && f.method === undefined && f.id !== undefined && f.id !== null ? JSON.stringify(f.id) : undefined);

interface Call {
  /** The recorded call's id, as JSON. */
  id: string;
  /** Core's frames that followed it, up to the next call. */
  after: Frame[];
}

interface Script {
  /** Core's frames before the first call (sent on connect). */
  greeting: Frame[];
  calls: Map<string, Call[]>;
}

function scripts(cassette: Cassette): Script[] {
  const byConn = new Map<number, Frame[]>();
  for (const f of cassette.frames) byConn.set(f.conn ?? 0, [...(byConn.get(f.conn ?? 0) ?? []), f]);
  return [...byConn.keys()].sort((a, b) => a - b).map((conn) => {
    const greeting: Frame[] = [];
    const calls = new Map<string, Call[]>();
    let current: Call | undefined;
    for (const f of byConn.get(conn) ?? []) {
      if (f.dir === "send") {
        current = { id: JSON.stringify(parse(f.text)?.id ?? null), after: [] };
        const k = keyOf(f.text);
        calls.set(k, [...(calls.get(k) ?? []), current]);
      } else if (current) {
        current.after.push(f);
      } else {
        greeting.push(f);
      }
    }
    return { greeting, calls };
  });
}

export async function startCassetteDaemon(cassette: Cassette, opts: { port?: number } = {}): Promise<CassetteDaemon> {
  const mismatches: string[] = [];
  const wss = new WebSocketServer({ host: "127.0.0.1", port: opts.port ?? 0 });
  await new Promise<void>((r) => wss.once("listening", () => { r(); }));
  const recorded = scripts(cassette);
  let conns = 0;

  wss.on("connection", (ws, req) => {
    if (new URL(req.url ?? "/", "ws://x").pathname !== "/control/ws") {
      ws.close(1008, "unauthorized");
      return;
    }
    const conn = conns++;
    const script = recorded[Math.min(conn, recorded.length - 1)] ?? { greeting: [], calls: new Map<string, Call[]>() };
    const queues = new Map([...script.calls].map(([k, v]) => [k, [...v]]));
    /** Recorded call id → the client's id for it. */
    const ids = new Map<string, unknown>();
    /** Replies to calls the client has not made yet (calls that came in another order). */
    const held = new Map<string, Frame[]>();
    const redactor = new Redactor();

    const send = (f: Frame) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      const parsed = parse(f.text);
      const rid = replyId(parsed);
      if (rid === undefined || !parsed) {
        ws.send(f.text);
        return;
      }
      if (!ids.has(rid)) {
        held.set(rid, [...(held.get(rid) ?? []), f]);
        return;
      }
      const theirs = ids.get(rid);
      ws.send(JSON.stringify(theirs) === rid ? f.text : JSON.stringify({ ...parsed, id: theirs }));
    };
    for (const f of script.greeting) send(f);

    ws.on("message", (raw) => {
      const got = rawText(raw);
      const k = keyOf(redactor.frame(got, conn));
      const call = queues.get(k)?.shift();
      if (!call) {
        mismatches.push(`connection ${String(conn)}: no recorded call left for ${got.slice(0, 200)}`);
        ws.close(1011, "not in the cassette");
        return;
      }
      ids.set(call.id, parse(got)?.id ?? null);
      for (const f of held.get(call.id) ?? []) send(f);
      held.delete(call.id);
      for (const f of call.after) send(f);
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
