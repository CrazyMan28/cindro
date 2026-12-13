/**
 * Records a cassette from a live jarvisd (F07): a fresh Core with the mock brain, one api-brain
 * chat turn, every frame both ways through the recorder, saved redacted.
 *
 *   JARVISD=…/build/daemon/jarvisd bun tests/fake-daemon/record.ts [name]
 *
 * A raw socket, not WsLink, so the frames are exactly what Contract A carries and the script
 * runs under plain bun.
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import WebSocket from "ws";
import { rawText } from "../contract/text";
import { startJarvisd } from "../contract/harness/jarvisd";
import { startMockBrain } from "../contract/harness/mockBrain";
import { MOCK_MODEL } from "../contract/harness/session";
import { CASSETTE_DIR } from "./cassette";
import { startRecorder } from "./recorder";

const name = process.argv[2] ?? "api-chat-turn";
const brain = await startMockBrain([{ when: (r) => r.lastUserText().includes("CASSETTE_HELLO"), say: "Hello from the recorded turn." }]);
const d = await startJarvisd({ mockBrain: brain });
const rec = await startRecorder({ upstream: d.url, token: d.adminToken });
try {
  const ws = new WebSocket(`${rec.url}?token=cassette-client-placeholder-key`);
  const replies = new Map<number, (v: Record<string, unknown>) => void>();
  ws.on("message", (raw) => {
    const f = JSON.parse(rawText(raw)) as { id?: number; result?: Record<string, unknown>; error?: unknown };
    if (typeof f.id === "number") replies.get(f.id)?.(f.error ? { error: f.error } : (f.result ?? {}));
  });
  await new Promise((r) => ws.once("open", r));
  let next = 1;
  const call = (method: string, params: Record<string, unknown> = {}) =>
    new Promise<Record<string, unknown>>((ok) => {
      const id = next++;
      replies.set(id, ok);
      ws.send(JSON.stringify({ v: 1, id, method, params }));
    });

  await call("ping");
  // What every link does on connect (F06, ARCHITECTURE 4.4), in WsLink's order: subscribe at
  // once, the caller's first call right behind it, events.since when the subscribe answers.
  const subscribed = call("session.subscribe", { session_ids: [], mode: "replace", since_seq: {} });
  const standing = call("bots.standing", { id: "exec" });
  await subscribed;
  const caughtUp = call("events.since", { gseq: 0, limit: 1 });
  const { session_id: sid } = (await standing) as { session_id: string };
  await caughtUp;
  await call("session.switch_brain", { session_id: sid, brain: "api", model: MOCK_MODEL });
  await call("session.send", { session_id: sid, text: "CASSETTE_HELLO, say hi" });
  await brain.drained(30_000);
  for (let i = 0; i < 150; i++) {
    const h = (await call("session.history", { session_id: sid })) as { events?: { ev?: { kind?: string } }[] };
    if ((h.events ?? []).some((e) => e.ev?.kind === "final")) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  ws.close();
  await new Promise((r) => setTimeout(r, 200));
  const out = resolve(CASSETTE_DIR, `${name}.json`);
  writeFileSync(out, `${JSON.stringify(rec.cassette(name), null, 1)}\n`);
  console.log(`wrote ${out} (${String(rec.raw().length)} frames)`);
} finally {
  await rec.close();
  await d.stop();
  await brain.close();
}
