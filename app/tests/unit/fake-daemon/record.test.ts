/**
 * F07 review: `bun run cassettes:record` never writes a partial cassette. A call Core answers
 * with an error, a call it never answers, or a turn that never reaches `final` fails the
 * recording at once with what went wrong, and nothing is saved. Run against the fake jarvisd.
 */
import { spawnSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { CASSETTE_DIR } from "../../fake-daemon/cassette";
import { fakeJarvisdDir } from "../harness/fixtures/bin";

const RECORD = resolve(import.meta.dirname, "../../fake-daemon/record.ts");

function record(replies: Record<string, unknown>, env: Record<string, string> = {}) {
  const fake = fakeJarvisdDir({ FAKE_JARVISD_REPLIES: JSON.stringify(replies) });
  const name = `zz-record-test-${String(process.pid)}-${String(Date.now())}`;
  const out = join(CASSETTE_DIR, `${name}.json`);
  const t0 = Date.now();
  try {
    const r = spawnSync("bun", [RECORD, name], {
      encoding: "utf8",
      timeout: 15_000,
      env: { ...process.env, JARVISD: fake.bin, ...env },
    });
    return { status: r.status, stderr: `${r.stderr}${r.stdout}`, ms: Date.now() - t0, wrote: existsSync(out) };
  } finally {
    rmSync(out, { force: true });
    rmSync(fake.dir, { recursive: true, force: true });
  }
}

const turn = { "bots.standing": { session_id: "sess_fake" }, "session.switch_brain": { brain: "api" }, "session.send": { accepted: true } };

describe.skipIf(process.platform === "win32")("cassettes:record", () => {
  it("fails at once on an error reply, naming the call, and writes nothing", () => {
    const r = record({ "bots.standing": { error: { code: "not_found", message: "no such bot" } } });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/bots\.standing[\s\S]*not_found/);
    expect(r.wrote).toBe(false);
    expect(r.ms).toBeLessThan(12_000);
  }, 20_000);

  it("fails when a call is never answered (a per-call timeout), and writes nothing", () => {
    const r = record({ "bots.standing": "silent" }, { CINDRO_RECORD_CALL_MS: "1000" });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/bots\.standing[\s\S]*(no answer|timed out)/);
    expect(r.wrote).toBe(false);
  }, 20_000);

  it("fails when the turn never reaches final, and writes nothing", () => {
    const r = record({ ...turn, "session.history": { events: [] } }, { CINDRO_RECORD_FINAL_MS: "1500" });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/no final/);
    expect(r.wrote).toBe(false);
  }, 20_000);
});
