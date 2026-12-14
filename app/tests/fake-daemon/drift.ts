/**
 * Cassette drift (F07, ARCHITECTURE 10.1): compares a fresh recording with the committed
 * cassette and reports protocol drift, not run-to-run noise.
 *
 * Compared: the calls each connection makes (in order, a repeated poll counted once), the
 * events Core sends (a `session.event` by its `ev.kind`), and the shape of every reply and
 * event: each key path with the type of its value, the union over every time it was seen.
 * Not compared: values (timestamps, session/thread/job ids, request ids, the handoff note,
 * text) and how many times an event came. Keys that are ids themselves (a map keyed by
 * session id) count as one `<id>` key.
 *
 *   JARVISD=…/build/daemon/jarvisd bun tests/fake-daemon/drift.ts [name]
 *
 * re-records `name` (default api-chat-turn) into test-results/cassette-drift/ and exits 1 with
 * the differences when it drifted from tests/fake-daemon/cassettes/<name>.json.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { readCassette, type Cassette } from "./cassette";
import { recordApiChatTurn } from "./record";

/** key path → the value types seen there */
type Shape = Map<string, Set<string>>;

interface Structure {
  /** Per connection, the methods called in order (consecutive repeats once). */
  calls: Map<number, string[]>;
  /** method → the shape of its replies */
  replies: Map<string, Shape>;
  /** event name → the shape of its frames */
  events: Map<string, Shape>;
}

/** A key that is an id (sess_…, job_…, api_…, a uuid, a number), not a field name. */
const ID_KEY = /^(?:sess|job|api|thread|bot|order|appr|q|dev)_[0-9a-z]{6,}$|^[0-9a-f]{8}-[0-9a-f]{4}-|^\d+$/i;

const typeOf = (v: unknown) => (v === null ? "null" : Array.isArray(v) ? "array" : typeof v);

function shapeInto(shape: Shape, path: string, v: unknown) {
  const at = shape.get(path) ?? new Set<string>();
  at.add(typeOf(v));
  shape.set(path, at);
  if (Array.isArray(v)) {
    for (const x of v) shapeInto(shape, `${path}[]`, x);
  } else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) shapeInto(shape, `${path}.${ID_KEY.test(k) ? "<id>" : k}`, x);
  }
}

function addShape(into: Map<string, Shape>, name: string, frame: Record<string, unknown>) {
  const shape = into.get(name) ?? new Map<string, Set<string>>();
  for (const [k, v] of Object.entries(frame)) shapeInto(shape, k, v);
  into.set(name, shape);
}

function structure(c: Cassette): Structure {
  const s: Structure = { calls: new Map(), replies: new Map(), events: new Map() };
  const methods = new Map<string, string>();
  for (const f of c.frames) {
    let frame: Record<string, unknown>;
    try {
      frame = JSON.parse(f.text) as Record<string, unknown>;
    } catch {
      continue;
    }
    const conn = f.conn ?? 0;
    const idKey = `${String(conn)}:${JSON.stringify(frame.id ?? null)}`;
    if (f.dir === "send" && typeof frame.method === "string") {
      methods.set(idKey, frame.method);
      const calls = s.calls.get(conn) ?? [];
      if (calls.at(-1) !== frame.method) calls.push(frame.method);
      s.calls.set(conn, calls);
    } else if (f.dir === "recv" && typeof frame.event === "string") {
      const kind = (frame.data as { ev?: { kind?: unknown } } | undefined)?.ev?.kind;
      addShape(s.events, typeof kind === "string" ? `${frame.event}:${kind}` : frame.event, frame);
    } else if (f.dir === "recv" && frame.id !== undefined) {
      addShape(s.replies, methods.get(idKey) ?? "(a call not in the cassette)", frame);
    }
  }
  return s;
}

const types = (t: Set<string> | undefined) => [...(t ?? [])].sort().join("|");

function diffShapes(where: string, a: Shape, b: Shape): string[] {
  const out: string[] = [];
  for (const path of [...new Set([...a.keys(), ...b.keys()])].sort()) {
    const [ta, tb] = [a.get(path), b.get(path)];
    if (!tb) out.push(`${where} ${path}: only in the committed cassette (${types(ta)})`);
    else if (!ta) out.push(`${where} ${path}: only in the fresh recording (${types(tb)})`);
    else if (types(ta) !== types(tb)) out.push(`${where} ${path}: committed ${types(ta)}, fresh ${types(tb)}`);
  }
  return out;
}

function diffNamed(what: string, a: Map<string, Shape>, b: Map<string, Shape>): string[] {
  const out: string[] = [];
  for (const name of [...new Set([...a.keys(), ...b.keys()])].sort()) {
    const [sa, sb] = [a.get(name), b.get(name)];
    if (!sb) out.push(`${what} ${name}: only in the committed cassette`);
    else if (!sa) out.push(`${what} ${name}: only in the fresh recording`);
    else out.push(...diffShapes(`${what} ${name}`, sa, sb));
  }
  return out;
}

/** Every structural difference between the committed cassette and a fresh one; [] when none. */
export function diffCassettes(committed: Cassette, fresh: Cassette): string[] {
  const [a, b] = [structure(committed), structure(fresh)];
  const out: string[] = [];
  for (const conn of [...new Set([...a.calls.keys(), ...b.calls.keys()])].sort((x, y) => x - y)) {
    const [ca, cb] = [a.calls.get(conn) ?? [], b.calls.get(conn) ?? []];
    if (ca.join(",") !== cb.join(",")) {
      out.push(`calls on connection ${String(conn)}: committed ${ca.join(", ") || "none"}; fresh ${cb.join(", ") || "none"}`);
    }
  }
  out.push(...diffNamed("reply to", a.replies, b.replies), ...diffNamed("event", a.events, b.events));
  return out;
}

if ((import.meta as { main?: boolean }).main) {
  const name = process.argv[2] ?? "api-chat-turn";
  try {
    const fresh = await recordApiChatTurn(name);
    const dir = resolve(import.meta.dirname, "../../test-results/cassette-drift");
    mkdirSync(dir, { recursive: true });
    writeFileSync(resolve(dir, `${name}.json`), `${JSON.stringify(fresh, null, 1)}\n`);
    const drift = diffCassettes(readCassette(`${name}.json`), fresh);
    if (drift.length) {
      console.error(`${name}: the protocol drifted from the committed cassette (fresh copy in ${dir}):\n${drift.map((d) => `  - ${d}`).join("\n")}`);
      console.error(`If the change is intended, re-record: JARVISD=… bun run cassettes:record ${name}`);
      process.exit(1);
    }
    console.log(`${name}: no drift`);
  } catch (e) {
    console.error(`cassette drift check failed: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}
