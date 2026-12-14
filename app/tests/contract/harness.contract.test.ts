/**
 * F07: the live harness checks itself — start, ping, teardown, its logs on failure — and a
 * scripted mock brain drives a real api session turn through jarvisd.
 */
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import "../../src/protocol/contractA/methods/core";
import { WsLink } from "../../src/protocol/link/WsLink";
import { startJarvisd, withJarvisd } from "./harness/jarvisd";
import { startMockBrain } from "./harness/mockBrain";
import { apiChat, untilEvents } from "./harness/session";

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe("live harness", () => {
  it("starts jarvisd, answers ping, and tears down: the process is gone and its HOME removed", async () => {
    const d = await startJarvisd();
    const link = new WsLink({ url: d.url, token: d.adminToken });
    await link.connect();
    await expect(link.call("ping", {})).resolves.toBeTypeOf("object");
    link.close();
    expect(alive(d.pid)).toBe(true);
    await d.stop();
    expect(alive(d.pid)).toBe(false);
    expect(existsSync(d.home)).toBe(false);
  }, 90_000);

  // A POSIX sh script stands in for a broken jarvisd; Windows has no sh to run it.
  it.skipIf(process.platform === "win32")("fails fast with the daemon's own output and exit code when it dies at start", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cindro-badd-"));
    try {
      const bin = join(dir, "jarvisd");
      writeFileSync(bin, "#!/bin/sh\necho 'boom: config is broken' >&2\nexit 3\n");
      chmodSync(bin, 0o755);
      const t0 = Date.now();
      await expect(startJarvisd({ bin })).rejects.toThrow(/exit(ed)? (code )?3[\s\S]*boom: config is broken/);
      expect(Date.now() - t0).toBeLessThan(10_000);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it("points api sessions at the mock brain: a scripted turn streams to final", async () => {
    const brain = await startMockBrain([{ when: (r) => r.lastUserText().includes("MOCK_HELLO"), say: "Hi, I am the scripted model." }]);
    try {
      await withJarvisd({ mockBrain: brain }, async (d) => {
        const link = new WsLink({ url: d.url, token: d.adminToken });
        try {
          await link.connect();
          const sid = await apiChat(link);
          await link.callRaw("session.send", { session_id: sid, text: "MOCK_HELLO there" });
          const events = await untilEvents(link, sid, (evs) => evs.some((e) => e.kind === "final"), 30_000);
          expect(events).toContainEqual(expect.objectContaining({ kind: "message", role: "assistant", text: "Hi, I am the scripted model." }));
          await brain.drained(5_000);
        } finally {
          link.close();
        }
      });
    } finally {
      await brain.close();
    }
  }, 90_000);
});
