/**
 * The live jarvisd harness (ARCHITECTURE 10.2): a real `build/daemon/jarvisd` in a throwaway
 * HOME with free ports. Tests read its tokens here, in Node; the app never does (TauriLink).
 */
import { spawn, type ChildProcess } from "node:child_process";
import { closeSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, openSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { freePort } from "./ports";

export interface JarvisdOpts {
  /** The daemon binary; default jarvisdPath(). */
  bin?: string;
  /** Points every api-brain turn at this scripted model (JARVIS_API_BASE_URL, loopback only). */
  mockBrain?: { baseUrl: string };
  /** Extra environment for the daemon. */
  env?: Record<string, string>;
  /** Files written into the throwaway HOME before Core starts (path relative to HOME → contents). */
  files?: Record<string, string>;
}

export interface Jarvisd {
  url: string;
  controlPort: number;
  devicePort: number;
  adminToken: string;
  engineToken: string;
  home: string;
  /** The running daemon's pid (a new one after restart()). */
  readonly pid: number;
  log(): string;
  /** Kills Core at once (as a crash would) and keeps its HOME, ports and keys (F06). */
  kill(): Promise<void>;
  /** Starts the same Core again on the same HOME, ports and keys, once it listens. */
  restart(): Promise<void>;
  stop(): Promise<void>;
}

/** Where the built daemon is: $JARVISD, else the repo's build/daemon/jarvisd. */
export function jarvisdPath(): string {
  return process.env.JARVISD ?? resolve(import.meta.dirname, "../../../../build/daemon/jarvisd");
}

/** True once something accepts TCP on the port. */
const listening = (port: number) =>
  new Promise<boolean>((ok) => {
    const s = connect(port, "127.0.0.1");
    s.once("connect", () => { s.destroy(); ok(true); });
    s.once("error", () => { s.destroy(); ok(false); });
  });

const STARTUP_POLLS = 900;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function startJarvisd(opts: JarvisdOpts = {}): Promise<Jarvisd> {
  const bin = opts.bin ?? jarvisdPath();
  if (!existsSync(bin)) throw new Error(`jarvisd not built at ${bin} (set JARVISD or build the daemon)`);
  const home = mkdtempSync(join(tmpdir(), "cindro-contract-"));
  const cfg = join(home, ".config", "jarvis");
  mkdirSync(cfg, { recursive: true });
  mkdirSync(join(home, "run"), { mode: 0o700 });
  const [controlPort, devicePort] = [await freePort(), await freePort()];
  writeFileSync(join(cfg, "config.toml"), `let_jarvis_use_computer = false\n[ports]\ncontrol = ${String(controlPort)}\ndevice = ${String(devicePort)}\n`);
  for (const [rel, body] of Object.entries(opts.files ?? {})) {
    const path = join(home, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, body, { mode: 0o600 });
  }
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (!/^(JARVIS_|XDG_CONFIG_HOME|XDG_DATA_HOME|PYTHONPATH)/.test(k)) env[k] = v;
  }
  Object.assign(env, { HOME: home, QT_QPA_PLATFORM: "offscreen", XDG_RUNTIME_DIR: join(home, "run"), JARVIS_DEVICE_HEARTBEAT_MS: "1000" });
  if (opts.mockBrain) env.JARVIS_API_BASE_URL = opts.mockBrain.baseUrl;
  Object.assign(env, opts.env);
  const logPath = join(home, "jarvisd.log");
  let proc!: ChildProcess;
  let spawnError: Error | undefined;
  const launch = () => {
    // Appends on restart, so the log keeps both runs.
    const out = openSync(logPath, "a");
    spawnError = undefined;
    try {
      proc = spawn(bin, [], { env, stdio: ["ignore", out, out], detached: true });
    } finally {
      // The child has its own copy; keeping ours would leak one per launch.
      closeSync(out);
    }
    proc.on("error", (e) => { spawnError = e; });
  };
  /** Signals the daemon's whole process group (it was started detached, as the group's leader). */
  const signal = (sig: NodeJS.Signals) => {
    const pid = proc.pid;
    if (pid === undefined) return;
    try {
      process.kill(-pid, sig);
    } catch {
      proc.kill(sig);
    }
  };
  launch();

  const adminPath = join(cfg, "admin", "admin_token");
  const enginePath = join(cfg, "control_token");
  const exited = () => proc.exitCode !== null || proc.signalCode !== null || spawnError !== undefined;
  /** Throws with the log; a first start removes HOME, a failed restart keeps it (stop() removes it). */
  let keepHome = false;
  const fail = (why: string): never => {
    if (!exited()) signal("SIGKILL");
    const log = readFileSync(logPath, "utf8").slice(-4000);
    if (!keepHome) rmSync(home, { recursive: true, force: true });
    throw new Error(`${why}:\n${log}`);
  };
  // A loaded CI box can take well over 10 s to bring jarvisd up; one that died says so at once.
  for (let i = 0; i < STARTUP_POLLS && !(existsSync(adminPath) && existsSync(enginePath)); i++) {
    if (exited()) {
      await sleep(50); // let its last output reach the log
      fail(spawnError ? `jarvisd could not start: ${spawnError.message}` : `jarvisd exited at start (exit code ${String(proc.exitCode ?? proc.signalCode)})`);
    }
    await sleep(50);
  }
  if (!existsSync(adminPath) || !existsSync(enginePath)) {
    fail(`jarvisd did not write its control keys within ${String((STARTUP_POLLS * 50) / 1000)} s`);
  }
  // The keys are written before the control socket listens.
  const untilListening = async () => {
    for (let i = 0; i < STARTUP_POLLS && !(await listening(controlPort)); i++) {
      if (exited()) fail(`jarvisd exited at start (exit code ${String(proc.exitCode ?? proc.signalCode)})`);
      await sleep(50);
    }
    if (!(await listening(controlPort))) fail(`jarvisd did not listen on ${String(controlPort)} within ${String((STARTUP_POLLS * 50) / 1000)} s`);
  };
  await untilListening();
  const running = () => proc.exitCode === null && proc.signalCode === null;
  const kill = async () => {
    signal("SIGKILL");
    for (let i = 0; i < 200 && running(); i++) await sleep(25);
    // Until the port is free, a restart could not bind it.
    for (let i = 0; i < 200 && (await listening(controlPort)); i++) await sleep(25);
  };
  const stop = async () => {
    if (running()) {
      signal("SIGTERM");
      for (let i = 0; i < 100 && running(); i++) await sleep(50);
    }
    // Whatever is left in the group (the daemon, or a child it left behind) goes now.
    signal("SIGKILL");
    rmSync(home, { recursive: true, force: true });
  };
  return {
    url: `ws://127.0.0.1:${String(controlPort)}/control/ws`,
    controlPort,
    devicePort,
    adminToken: readFileSync(adminPath, "utf8").trim(),
    engineToken: readFileSync(enginePath, "utf8").trim(),
    home,
    get pid() {
      return proc.pid ?? -1;
    },
    log: () => readFileSync(logPath, "utf8"),
    kill,
    restart: async () => {
      await kill();
      keepHome = true;
      launch();
      await untilListening();
    },
    stop,
  };
}
