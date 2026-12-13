/**
 * F07 review: the harness checks that the daemon listening on its port is the one it started
 * (a freed port can be taken before jarvisd binds it) and retries with new ports; it finds
 * `jarvisd.exe` on Windows; and a failed live test keeps the daemon's log.
 */
import { createServer, type Server } from "node:net";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import WebSocket from "ws";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as harness from "../../contract/harness/jarvisd";
import { freePort } from "../../contract/harness/ports";
import { fakeJarvisdDir } from "./fixtures/bin";

vi.mock("../../contract/harness/ports", async (orig) => {
  const real = await orig<typeof import("../../contract/harness/ports")>();
  return { freePort: vi.fn(real.freePort) };
});

const { startJarvisd } = harness;
// The API under test (typed here until the harness has it).
type Opts = harness.JarvisdOpts & { logDir?: string };
type Stop = (o?: { failed?: boolean }) => Promise<string | undefined>;
const jarvisdPath = harness.jarvisdPath as (env: NodeJS.ProcessEnv, platform: NodeJS.Platform) => string;
const stopOf = (d: harness.Jarvisd): Stop => (o) => (d.stop as (o?: { failed?: boolean }) => Promise<string | undefined>)(o);
type WithJarvisd = (o: Opts, fn: (d: harness.Jarvisd) => Promise<unknown>) => Promise<unknown>;
const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
  vi.restoreAllMocks();
});

/** A listener that is not jarvisd: it takes the connection and hangs up. */
async function squatter(): Promise<{ port: number; server: Server }> {
  const server = createServer((s) => s.destroy());
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => { r(); }));
  cleanup.push(() => new Promise((r) => server.close(r)));
  const a = server.address();
  return { port: typeof a === "object" && a ? a.port : 0, server };
}

const ping = (url: string, token: string) =>
  new Promise<unknown>((ok, fail) => {
    const ws = new WebSocket(`${url}?token=${token}`);
    ws.once("open", () => { ws.send(JSON.stringify({ v: 1, id: 1, method: "ping", params: {} })); });
    ws.once("message", (raw: Buffer) => { ws.close(); ok(JSON.parse(raw.toString("utf8"))); });
    ws.once("error", fail);
  });

function fake() {
  const f = fakeJarvisdDir();
  cleanup.push(() => { rmSync(f.dir, { recursive: true, force: true }); });
  return f.bin;
}

describe("jarvisdPath", () => {
  it("is $JARVISD when set, else build/daemon/jarvisd, with .exe on Windows", () => {
    expect(jarvisdPath({ JARVISD: "/x/jarvisd" }, "linux")).toBe("/x/jarvisd");
    expect(jarvisdPath({}, "linux")).toBe(resolve(import.meta.dirname, "../../../../build/daemon/jarvisd"));
    expect(jarvisdPath({}, "win32")).toBe(resolve(import.meta.dirname, "../../../../build/daemon/jarvisd.exe"));
  });
});

describe.skipIf(process.platform === "win32")("a port taken before jarvisd binds it", () => {
  it.each(["serve", "stay"])("retries with new ports when its control port is someone else's (daemon mode %s)", async (mode) => {
    const taken = await squatter();
    vi.mocked(freePort).mockResolvedValueOnce(taken.port);
    const d = await startJarvisd({ bin: fake(), env: { FAKE_JARVISD_MODE: mode } });
    cleanup.push(() => d.stop());
    expect(d.controlPort).not.toBe(taken.port);
    await expect(ping(d.url, d.adminToken)).resolves.toMatchObject({ id: 1, ok: true });
  }, 30_000);
});

describe.skipIf(process.platform === "win32")("logs on failure", () => {
  it("stop({failed}) prints the daemon's log tail and keeps a copy in test-results/jarvisd", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const d = await startJarvisd({ bin: fake() });
    const saved = await stopOf(d)({ failed: true });
    expect(saved).toBeTypeOf("string");
    cleanup.push(() => { if (saved) rmSync(saved, { force: true }); });
    expect(saved).toContain(join("test-results", "jarvisd"));
    expect(readFileSync(saved ?? "", "utf8")).toContain("control WS listening");
    expect(err.mock.calls.flat().join("\n")).toContain("control WS listening");
    expect(existsSync(d.home)).toBe(false);
  });

  it("a passing stop() keeps nothing", async () => {
    const d = await startJarvisd({ bin: fake() });
    expect(await stopOf(d)()).toBeUndefined();
  });

  it("withJarvisd stops the daemon and keeps its log only when the body throws", async () => {
    expect(harness).toHaveProperty("withJarvisd");
    const out = mkdtempSync(join(tmpdir(), "cindro-wj-"));
    cleanup.push(() => { rmSync(out, { recursive: true, force: true }); });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const withJarvisd = (harness as unknown as { withJarvisd: WithJarvisd }).withJarvisd;
    let home = "";
    await expect(withJarvisd({ bin: fake(), logDir: out }, (d) => {
      home = d.home;
      return Promise.reject(new Error("the test failed"));
    })).rejects.toThrow("the test failed");
    expect(existsSync(home)).toBe(false);
    expect(readdirSync(out)).toHaveLength(1);
    expect(readFileSync(join(out, readdirSync(out)[0] ?? ""), "utf8")).toContain("control WS listening");
    await withJarvisd({ bin: fake(), logDir: out }, () => Promise.resolve());
    expect(readdirSync(out)).toHaveLength(1);
  });
});
