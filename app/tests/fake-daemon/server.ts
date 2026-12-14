/**
 * The cassette daemon (F07): plays a cassette to whoever connects to `/control/ws`.
 *
 * Each connection starts over: the k-th connection plays the k-th recorded one (the last one
 * again once they run out). A frame the client sends is matched by its method and params,
 * ignoring its `id` and `params.request_id`, against the recorded calls not yet played (one
 * queue per method and params, so calls may come in another order: F06's resume runs beside
 * the caller's calls). Core's frames go out in recorded order, each once the call it belongs to
 * has come, a reply with its id set to the client's own; a client that sends the same frames as
 * the recording gets them byte for byte. Calls recorded before the client's first are not
 * waited for. A recorded call the client skips between calls it made is a gap: Core's frames
 * wait for it, and if it does not come within `stallMs` the connection is reported and closed
 * with 1011 (F06). So is a frame the cassette has no call left for: it is never answered with
 * made-up data.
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

export interface CassetteDaemonOpts {
  port?: number;
  /** How long Core's next recorded frame may wait on a call that has not come. */
  stallMs?: number;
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

/** One frame of a recorded connection. */
interface Step {
  frame: Frame;
  /** A call: its key (what has to match). */
  key?: string;
  /**
   * Core's frame: the index of the call it belongs to (a reply: the call it answers; an event:
   * the call before it), or -1 for what Core sent before any call.
   */
  trigger: number;
  /** Core's frame: a reply (re-addressed to the client's id). */
  reply: boolean;
}

interface Script {
  steps: Step[];
  /** By key: the indexes of the recorded calls of that shape, in order. */
  calls: Map<string, number[]>;
}

function scripts(cassette: Cassette): Script[] {
  const byConn = new Map<number, Frame[]>();
  for (const f of cassette.frames) byConn.set(f.conn ?? 0, [...(byConn.get(f.conn ?? 0) ?? []), f]);
  return [...byConn.keys()].sort((a, b) => a - b).map((conn) => {
    const steps: Step[] = [];
    const calls = new Map<string, number[]>();
    /** Recorded call id (as JSON) → the index of its latest call. */
    const byId = new Map<string, number>();
    let last = -1;
    (byConn.get(conn) ?? []).forEach((frame, index) => {
      const parsed = parse(frame.text);
      if (frame.dir === "send") {
        const key = keyOf(frame.text);
        calls.set(key, [...(calls.get(key) ?? []), index]);
        byId.set(JSON.stringify(parsed?.id ?? null), index);
        last = index;
        steps.push({ frame, key, trigger: index, reply: false });
        return;
      }
      const rid = replyId(parsed);
      const answers = rid === undefined ? undefined : byId.get(rid);
      steps.push({ frame, trigger: answers ?? last, reply: answers !== undefined });
    });
    return { steps, calls };
  });
}

export async function startCassetteDaemon(cassette: Cassette, opts: CassetteDaemonOpts = {}): Promise<CassetteDaemon> {
  const mismatches: string[] = [];
  const wss = new WebSocketServer({ host: "127.0.0.1", port: opts.port ?? 0 });
  await new Promise<void>((r) => wss.once("listening", () => { r(); }));
  const recorded = scripts(cassette);
  const stallMs = opts.stallMs ?? 2000;
  let conns = 0;

  wss.on("connection", (ws, req) => {
    if (new URL(req.url ?? "/", "ws://x").pathname !== "/control/ws") {
      ws.close(1008, "unauthorized");
      return;
    }
    const conn = conns++;
    const script = recorded[Math.min(conn, recorded.length - 1)] ?? { steps: [], calls: new Map<string, number[]>() };
    const { steps } = script;
    const queues = new Map([...script.calls].map(([k, v]) => [k, [...v]]));
    /** Recorded call index → the client's frame for it. */
    const made = new Map<number, Parsed | undefined>();
    /** Core's frames already sent (by index). */
    const sent = new Set<number>();
    const redactor = new Redactor();

    const send = (s: Step) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      const parsed = s.reply ? parse(s.frame.text) : undefined;
      if (!parsed) {
        ws.send(s.frame.text);
        return;
      }
      const theirs = made.get(s.trigger)?.id ?? null;
      ws.send(JSON.stringify(theirs) === JSON.stringify(parsed.id) ? s.frame.text : JSON.stringify({ ...parsed, id: theirs }));
    };

    let stall: ReturnType<typeof setTimeout> | undefined;
    ws.on("close", () => { clearTimeout(stall); });

    /**
     * Sends Core's frames in recorded order, each once the call it belongs to has come. A frame
     * whose call was recorded before the client's first one is not waited for (the client skips
     * it); one whose call has not come yet holds back the frames after it. When that call lies
     * between calls the client has made (a gap) and does not come within stallMs, it is reported.
     */
    const play = () => {
      const indexes = [...made.keys()];
      const lo = Math.min(...indexes);
      const hi = Math.max(...indexes);
      let blocker: number | undefined;
      for (let n = 0; n < steps.length; n++) {
        const s = steps[n];
        if (!s || s.frame.dir === "send" || sent.has(n)) continue;
        if (s.trigger === -1 || made.has(s.trigger)) {
          sent.add(n);
          send(s);
          continue;
        }
        if (s.trigger < lo) continue;
        blocker = s.trigger;
        break;
      }
      clearTimeout(stall);
      stall = undefined;
      if (blocker === undefined || blocker > hi) return;
      const gap = blocker;
      stall = setTimeout(() => {
        if (made.has(gap) || ws.readyState !== WebSocket.OPEN) return;
        mismatches.push(`connection ${String(conn)}: stalled at frame ${String(gap)}: waiting for ${(steps[gap]?.frame.text ?? "").slice(0, 200)}`);
        ws.close(1011, "cassette stalled");
      }, stallMs);
    };
    play();

    ws.on("message", (raw) => {
      const got = rawText(raw);
      const at = queues.get(keyOf(redactor.frame(got, conn)))?.shift();
      if (at === undefined) {
        mismatches.push(`connection ${String(conn)}: no recorded call left for ${got.slice(0, 200)}`);
        ws.close(1011, "not in the cassette");
        return;
      }
      made.set(at, parse(got));
      play();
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
