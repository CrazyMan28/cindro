/**
 * Records a cassette from a live jarvisd (F07): a fresh Core with the mock brain, one api-brain
 * chat turn, every frame both ways through the recorder, saved redacted.
 *
 *   JARVISD=…/build/daemon/jarvisd bun tests/fake-daemon/record.ts [name] [--out <dir>]
 *
 * A raw socket, not WsLink, so the frames are exactly what Contract A carries and the script
 * runs under plain bun. It makes the calls WsLink makes on connect (F06's resume), in its order,
 * and watches the chat's session as the app does.
 * Nothing is written unless the whole turn was recorded: an error reply (but to the resume's
 * session.subscribe or events.since, which the link also lets fail), a call with no answer (CINDRO_RECORD_CALL_MS, default 15 s) or a turn that never reaches
 * `final` (CINDRO_RECORD_FINAL_MS, default 30 s) fails the recording and exits 1.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import WebSocket from "ws";
import { rawText } from "../contract/text";
import { startJarvisd, type Jarvisd } from "../contract/harness/jarvisd";
import { startMockBrain } from "../contract/harness/mockBrain";
import { MOCK_MODEL } from "../contract/harness/session";
import { CASSETTE_DIR, type Cassette } from "./cassette";
import { startRecorder, type Recorder } from "./recorder";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const envMs = (k: string, dflt: number) => {
  const v = Number(process.env[k]);
  return Number.isFinite(v) && v > 0 ? v : dflt;
};

interface Reply {
  id?: unknown;
  ok?: boolean;
  result?: Record<string, unknown>;
  error?: unknown;
}

/** A Contract A client that rejects on an error reply, a timeout, or a closed socket. */
async function client(url: string, callMs: number) {
  const ws = new WebSocket(`${url}?token=cassette-client-placeholder-key`);
  const waiting = new Map<number, { method: string; ok: (r: Record<string, unknown>) => void; fail: (e: Error) => void }>();
  ws.on("message", (raw) => {
    const f = JSON.parse(rawText(raw)) as Reply;
    const w = typeof f.id === "number" ? waiting.get(f.id) : undefined;
    if (!w) return;
    if (typeof f.id === "number") waiting.delete(f.id);
    if (f.ok === false || f.error !== undefined) w.fail(new Error(`${w.method} failed: ${JSON.stringify(f.error)}`));
    else w.ok(f.result ?? {});
  });
  ws.on("close", () => {
    for (const w of waiting.values()) w.fail(new Error(`${w.method}: the socket closed before Core answered`));
    waiting.clear();
  });
  await new Promise<void>((ok, fail) => {
    const t = setTimeout(() => { fail(new Error(`could not open ${url} within ${String(callMs)} ms`)); }, callMs);
    ws.once("open", () => { clearTimeout(t); ok(); });
    ws.once("error", (e) => { clearTimeout(t); fail(e); });
  });
  let next = 1;
  const call = (method: string, params: Record<string, unknown> = {}) =>
    new Promise<Record<string, unknown>>((ok, fail) => {
      const id = next++;
      const t = setTimeout(() => {
        waiting.delete(id);
        fail(new Error(`${method}: no answer within ${String(callMs)} ms (timed out)`));
      }, callMs);
      waiting.set(id, {
        method,
        ok: (r) => { clearTimeout(t); ok(r); },
        fail: (e) => { clearTimeout(t); fail(e); },
      });
      ws.send(JSON.stringify({ v: 1, id, method, params }));
    });
  return { ws, call };
}

/** One api-brain chat turn against a fresh jarvisd, recorded and redacted. */
export async function recordApiChatTurn(name: string): Promise<Cassette> {
  const callMs = envMs("CINDRO_RECORD_CALL_MS", 15_000);
  const finalMs = envMs("CINDRO_RECORD_FINAL_MS", 30_000);
  const brain = await startMockBrain([{ when: (r) => r.lastUserText().includes("CASSETTE_HELLO"), say: "Hello from the recorded turn." }]);
  let d: Jarvisd | undefined;
  let rec: Recorder | undefined;
  let failed = true;
  try {
    d = await startJarvisd({ mockBrain: brain });
    rec = await startRecorder({ upstream: d.url, token: d.adminToken });
    const { ws, call } = await client(rec.url, callMs);
    await call("ping");
    // What every link does on connect (F06, ARCHITECTURE 4.4), in WsLink's order: subscribe at
    // once, the caller's first call right behind it, events.since when the subscribe answers.
    // Like the link, a Core without them (an error reply) still gets the rest of the turn.
    const resume = call("session.subscribe", { session_ids: [], mode: "replace", since_seq: {} })
      .catch(() => undefined)
      .then(() => call("events.since", { gseq: 0, limit: 1 }).catch(() => undefined));
    const [standing] = await Promise.all([call("bots.standing", { id: "exec" }), resume]);
    const sid = standing.session_id;
    if (typeof sid !== "string" || !sid) throw new Error(`bots.standing gave no session_id: ${JSON.stringify(standing)}`);
    // The chat watches its session (CoreLink.watchSessions), so Core streams the turn's
    // session.events to this connection (F06: only watched sessions' events are pushed).
    await call("session.subscribe", { session_ids: [sid], mode: "replace", since_seq: {} }).catch(() => undefined);
    await call("session.switch_brain", { session_id: sid, brain: "api", model: MOCK_MODEL });
    await call("session.send", { session_id: sid, text: "CASSETTE_HELLO, say hi" });
    const end = Date.now() + finalMs;
    for (;;) {
      const h = (await call("session.history", { session_id: sid })) as { events?: { ev?: { kind?: string } }[] };
      if ((h.events ?? []).some((e) => e.ev?.kind === "final")) break;
      if (Date.now() > end) throw new Error(`the turn never reached final within ${String(finalMs)} ms (no final in session.history)`);
      await sleep(200);
    }
    await brain.drained(5_000);
    ws.close();
    await sleep(200);
    failed = false;
    return rec.cassette(name);
  } finally {
    await rec?.close();
    await d?.stop({ failed });
    await brain.close();
  }
}

if ((import.meta as { main?: boolean }).main) {
  const args = process.argv.slice(2);
  const at = args.indexOf("--out");
  const outDir = at >= 0 ? (args[at + 1] ?? CASSETTE_DIR) : CASSETTE_DIR;
  const name = args.find((a, i) => !a.startsWith("--") && (at < 0 || i !== at + 1)) ?? "api-chat-turn";
  try {
    const cassette = await recordApiChatTurn(name);
    mkdirSync(outDir, { recursive: true });
    const out = resolve(outDir, `${name}.json`);
    writeFileSync(out, `${JSON.stringify(cassette, null, 1)}\n`);
    console.log(`wrote ${out} (${String(cassette.frames.length)} frames)`);
  } catch (e) {
    console.error(`cassettes:record failed, nothing written: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}
