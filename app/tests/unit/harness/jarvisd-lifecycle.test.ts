/**
 * F07 review: a live daemon never outlives its test. stop() ends jarvisd's whole process group
 * (Core's brains, MCP servers and workers are its children), waits for the exit before removing
 * HOME, and a runner that dies without stop() still takes its daemons with it.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readlinkSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startJarvisd, type Jarvisd } from "../../contract/harness/jarvisd";
import { alive, fakeJarvisdDir, report } from "./fixtures/bin";

const dirs: string[] = [];
const daemons: Jarvisd[] = [];
const pids: number[] = [];
afterEach(async () => {
  for (const d of daemons.splice(0)) await d.stop();
  for (const p of pids.splice(0)) {
    try {
      process.kill(p, "SIGKILL");
    } catch {
      // already gone
    }
  }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function gone(pid: number, ms: number): Promise<boolean> {
  for (let t = 0; t < ms; t += 50) {
    if (!alive(pid)) return true;
    await sleep(50);
  }
  return !alive(pid);
}

async function startFake(mode = "serve") {
  const fake = fakeJarvisdDir();
  const out = mkdtempSync(join(tmpdir(), "cindro-fakeout-"));
  dirs.push(fake.dir, out);
  const d = await startJarvisd({ bin: fake.bin, env: { FAKE_JARVISD_OUT: out, FAKE_JARVISD_MODE: mode } });
  daemons.push(d);
  const child = (report(out, "child.json") as { pid: number } | undefined)?.pid ?? -1;
  pids.push(child);
  return { d, child, fake, out };
}

describe.skipIf(process.platform === "win32")("daemon lifecycle", () => {
  it("stop() ends the daemon's children too (its whole process group)", async () => {
    const { d, child } = await startFake();
    expect(alive(child)).toBe(true);
    await d.stop();
    expect(await gone(child, 3_000)).toBe(true);
  });

  it("stop() kills a daemon that ignores SIGTERM and waits for it to exit before removing HOME", async () => {
    const { d } = await startFake("ignore-term");
    await d.stop();
    expect(alive(d.pid)).toBe(false);
    expect(existsSync(d.home)).toBe(false);
  }, 20_000);

  it("keeps no handle on the daemon's log open in the runner", async () => {
    const { d } = await startFake();
    const fds = existsSync("/proc/self/fd") ? readdirSync("/proc/self/fd") : [];
    const open = fds.map((fd) => {
      try {
        return readlinkSync(`/proc/self/fd/${fd}`);
      } catch {
        return "";
      }
    });
    expect(open.filter((p) => p.startsWith(d.home))).toEqual([]);
  });

  const runner = resolve(import.meta.dirname, "fixtures/runner.ts");
  it.each(["exit", "SIGTERM", "SIGINT"])("a runner that ends by %s without stop() takes its daemon and the daemon's children with it", async (how) => {
    const fake = fakeJarvisdDir();
    const out = mkdtempSync(join(tmpdir(), "cindro-fakeout-"));
    dirs.push(fake.dir, out);
    const proc = spawn("bun", [runner, fake.bin, out, how === "exit" ? "exit" : "wait"], { stdio: ["ignore", "pipe", "inherit"] });
    const line = await new Promise<string>((ok, fail) => {
      let buf = "";
      proc.stdout.on("data", (b: Buffer) => {
        buf += b.toString("utf8");
        if (buf.includes("\n")) ok(buf.split("\n")[0] ?? "");
      });
      proc.once("exit", (code) => { fail(new Error(`runner exited (${String(code)}) before starting the daemon`)); });
    });
    const { pid, home } = JSON.parse(line) as { pid: number; home: string };
    const child = (report(out, "child.json") as { pid: number } | undefined)?.pid ?? -1;
    pids.push(pid, child);
    if (how !== "exit") proc.kill(how as NodeJS.Signals);
    await new Promise((r) => proc.once("exit", r));
    expect(await gone(pid, 5_000)).toBe(true);
    expect(await gone(child, 5_000)).toBe(true);
    expect(existsSync(home)).toBe(false);
  }, 30_000);
});
