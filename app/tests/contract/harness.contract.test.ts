/**
 * F07: the live harness checks itself — start, ping, teardown, its logs on failure — and a
 * scripted mock brain drives a real api session turn through jarvisd.
 */
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import "../../src/protocol/contractA/methods/core";
import { WsLink } from "../../src/protocol/link/WsLink";
import { jarvisdPath, startJarvisd, withJarvisd } from "./harness/jarvisd";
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

/** True once `pid` is gone or only a zombie waiting for init to reap it (polls up to 2 s). */
async function gone(pid: number): Promise<boolean> {
  for (let i = 0; i < 80; i++) {
    let state: string;
    try {
      state = readFileSync(`/proc/${String(pid)}/stat`, "utf8").split(") ")[1]?.[0] ?? "";
    } catch {
      return true;
    }
    if (state === "Z" || !alive(pid)) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return false;
}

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

  it("kill() stops Core but keeps its HOME; restart() brings the same Core back on the same ports and keys (F06)", async () => {
    const d = await startJarvisd();
    try {
      const firstPid = d.pid;
      await d.kill();
      expect(alive(firstPid)).toBe(false);
      expect(existsSync(d.home)).toBe(true);
      await d.restart();
      expect(d.pid).not.toBe(firstPid);
      const link = new WsLink({ url: d.url, token: d.adminToken });
      await link.connect();
      await expect(link.call("ping", {})).resolves.toBeTypeOf("object");
      link.close();
    } finally {
      await d.stop();
    }
  }, 120_000);

  it("kill() and stop() end the daemon's whole process group, and launches leak no file handles (F06)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cindro-wrap-"));
    const bin = join(dir, "jarvisd");
    // A wrapper that leaves a child behind in the daemon's process group, then becomes jarvisd.
    writeFileSync(bin, '#!/bin/sh\nsleep 300 &\necho $! > "$HOME/child.pid"\nexec "$CINDRO_REAL_JARVISD" "$@"\n');
    chmodSync(bin, 0o755);
    const fds = () => readdirSync("/proc/self/fd").length;
    const before = fds();
    const d = await startJarvisd({ bin, env: { CINDRO_REAL_JARVISD: jarvisdPath() } });
    const child = () => Number(readFileSync(join(d.home, "child.pid"), "utf8").trim());
    try {
      const first = child();
      expect(alive(first)).toBe(true);
      await d.kill();
      expect(await gone(first)).toBe(true);
      await d.restart();
      const second = child();
      expect(alive(second)).toBe(true);
      await d.stop();
      expect(await gone(second)).toBe(true);
      expect(fds()).toBeLessThanOrEqual(before);
    } finally {
      await d.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it("a restart() that fails keeps HOME for the post-mortem; stop() still removes it (F06)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cindro-wrap-"));
    const bin = join(dir, "jarvisd");
    writeFileSync(bin, '#!/bin/sh\n[ -f "$HOME/fail-next" ] && { echo "refusing to start again" >&2; exit 3; }\nexec "$CINDRO_REAL_JARVISD" "$@"\n');
    chmodSync(bin, 0o755);
    const d = await startJarvisd({ bin, env: { CINDRO_REAL_JARVISD: jarvisdPath() } });
    try {
      writeFileSync(join(d.home, "fail-next"), "");
      await expect(d.restart()).rejects.toThrow(/refusing to start again|exit code 3/);
      expect(existsSync(d.home)).toBe(true);
      expect(d.log()).toMatch(/refusing to start again/);
    } finally {
      await d.stop();
      rmSync(dir, { recursive: true, force: true });
    }
    expect(existsSync(d.home)).toBe(false);
  }, 120_000);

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
