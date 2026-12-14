/**
 * The live jarvisd harness (ARCHITECTURE 10.2): a real `build/daemon/jarvisd` in a throwaway
 * HOME with free ports. Tests read its tokens here, in Node; the app never does (TauriLink).
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, openSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export interface Jarvisd {
  url: string;
  controlPort: number;
  devicePort: number;
  adminToken: string;
  engineToken: string;
  home: string;
  log(): string;
  stop(): Promise<void>;
}

/** Where the built daemon is: $JARVISD, else the repo's build/daemon/jarvisd. */
export function jarvisdPath(): string {
  return process.env.JARVISD ?? resolve(import.meta.dirname, "../../../../build/daemon/jarvisd");
}

const freePort = () =>
  new Promise<number>((ok, fail) => {
    const s = createServer();
    s.unref();
    s.on("error", fail);
    s.listen(0, "127.0.0.1", () => {
      const a = s.address();
      s.close(() => { ok(typeof a === "object" && a ? a.port : 0); });
    });
  });

const STARTUP_POLLS = 900;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function startJarvisd(): Promise<Jarvisd> {
  const bin = jarvisdPath();
  if (!existsSync(bin)) throw new Error(`jarvisd not built at ${bin} (set JARVISD or build the daemon)`);
  const home = mkdtempSync(join(tmpdir(), "cindro-contract-"));
  const cfg = join(home, ".config", "jarvis");
  mkdirSync(cfg, { recursive: true });
  mkdirSync(join(home, "run"), { mode: 0o700 });
  const [controlPort, devicePort] = [await freePort(), await freePort()];
  writeFileSync(join(cfg, "config.toml"), `let_jarvis_use_computer = false\n[ports]\ncontrol = ${String(controlPort)}\ndevice = ${String(devicePort)}\n`);
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (!/^(JARVIS_|XDG_CONFIG_HOME|XDG_DATA_HOME|PYTHONPATH)/.test(k)) env[k] = v;
  }
  Object.assign(env, { HOME: home, QT_QPA_PLATFORM: "offscreen", XDG_RUNTIME_DIR: join(home, "run"), JARVIS_DEVICE_HEARTBEAT_MS: "1000" });
  const logPath = join(home, "jarvisd.log");
  const out = openSync(logPath, "w");
  const proc: ChildProcess = spawn(bin, [], { env, stdio: ["ignore", out, out], detached: true });

  const adminPath = join(cfg, "admin", "admin_token");
  const enginePath = join(cfg, "control_token");
  // A loaded CI box can take well over 10 s to bring jarvisd up.
  for (let i = 0; i < STARTUP_POLLS && !(existsSync(adminPath) && existsSync(enginePath)); i++) await sleep(50);
  if (!existsSync(adminPath) || !existsSync(enginePath)) {
    proc.kill("SIGKILL");
    const log = readFileSync(logPath, "utf8").slice(-4000);
    rmSync(home, { recursive: true, force: true });
    throw new Error(`jarvisd did not write its control keys within ${String((STARTUP_POLLS * 50) / 1000)} s:\n${log}`);
  }
  const stop = async () => {
    const running = () => proc.exitCode === null && proc.signalCode === null;
    if (running()) {
      proc.kill("SIGTERM");
      for (let i = 0; i < 100 && running(); i++) await sleep(50);
      if (running()) proc.kill("SIGKILL");
    }
    rmSync(home, { recursive: true, force: true });
  };
  return {
    url: `ws://127.0.0.1:${String(controlPort)}/control/ws`,
    controlPort,
    devicePort,
    adminToken: readFileSync(adminPath, "utf8").trim(),
    engineToken: readFileSync(enginePath, "utf8").trim(),
    home,
    log: () => readFileSync(logPath, "utf8"),
    stop,
  };
}
