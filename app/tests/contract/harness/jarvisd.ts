/**
 * The live jarvisd harness (ARCHITECTURE 10.2): a real `build/daemon/jarvisd` in a throwaway
 * HOME with free ports. Tests read its tokens here, in Node; the app never does (TauriLink).
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { chmodSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { freePort } from "./ports";

/** The values both harnesses share (the Rust twin reads the same file). */
export interface HarnessVectors {
  heartbeat_ms: number;
  startup_limit_ms: number;
  poll_ms: number;
  connect_timeout_ms: number;
  port_attempts: number;
  stop_grace_ms: number;
  env_keep: string[];
  env_keep_prefixes: string[];
  env_drop: string[];
  env_set: Record<string, string>;
  inert_clis: string[];
}

export const HARNESS = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "../../vectors/harness.json"), "utf8"),
) as HarnessVectors;

/**
 * Stubs for the model CLIs (`claude`, `codex`) first on PATH: Core launches a CLI brain by name,
 * so a job worker gets a stub that exits 127 instead of the runner's real, signed-in CLI. On
 * Windows Core prefers a native `<cli>.exe` anywhere on PATH over a `.cmd`, so the dirs that
 * hold one are dropped from PATH too.
 */
function inertPath(home: string, hostPath: string, platform: NodeJS.Platform): string {
  const dir = join(home, "inert-bin");
  mkdirSync(dir, { recursive: true });
  for (const cli of HARNESS.inert_clis) {
    if (platform === "win32") {
      writeFileSync(join(dir, `${cli}.cmd`), `@echo cindro test harness: ${cli} is a stub; live tests never run a real model CLI 1>&2\r\n@exit /b 127\r\n`);
    } else {
      const p = join(dir, cli);
      writeFileSync(p, `#!/bin/sh\necho "cindro test harness: ${cli} is a stub; live tests never run a real model CLI" >&2\nexit 127\n`);
      chmodSync(p, 0o755);
    }
  }
  const kept = hostPath
    .split(delimiter)
    .filter((d) => d && !(platform === "win32" && HARNESS.inert_clis.some((c) => existsSync(join(d, `${c}.exe`)))));
  return [dir, ...kept].join(delimiter);
}

/**
 * The daemon's environment: only the allowlisted variables of `parent` (never a key, token,
 * proxy or model-CLI setting), the inert PATH, and the harness's own settings. The config dir
 * is set explicitly: on Windows Core's home is the profile dir, not $HOME.
 */
export function daemonEnv(
  home: string,
  extra: Record<string, string> = {},
  parent: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): NodeJS.ProcessEnv {
  const keep = new Set(HARNESS.env_keep);
  const drop = HARNESS.env_drop.map((r) => new RegExp(r, "i"));
  const env: NodeJS.ProcessEnv = {};
  let pathKey = "PATH";
  for (const [k, v] of Object.entries(parent)) {
    const up = k.toUpperCase();
    if (v === undefined) continue;
    if (!keep.has(up) && !HARNESS.env_keep_prefixes.some((p) => up.startsWith(p))) continue;
    if (drop.some((r) => r.test(up))) continue;
    if (up === "PATH") pathKey = k;
    env[k] = v;
  }
  env[pathKey] = inertPath(home, env[pathKey] ?? "", platform);
  Object.assign(env, HARNESS.env_set, {
    HOME: home,
    XDG_RUNTIME_DIR: join(home, "run"),
    JARVIS_CONFIG_DIR: join(home, ".config", "jarvis"),
    JARVIS_DEVICE_HEARTBEAT_MS: String(HARNESS.heartbeat_ms),
  });
  if (platform === "win32") env.USERPROFILE = home;
  Object.assign(env, extra);
  return env;
}

export interface JarvisdOpts {
  /** The daemon binary; default jarvisdPath(). */
  bin?: string;
  /** Points every api-brain turn at this scripted model (JARVIS_API_BASE_URL, loopback only). */
  mockBrain?: { baseUrl: string };
  /** Extra environment for the daemon. */
  env?: Record<string, string>;
}

export interface Jarvisd {
  url: string;
  controlPort: number;
  devicePort: number;
  adminToken: string;
  engineToken: string;
  home: string;
  pid: number;
  log(): string;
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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Something to end synchronously if the runner exits with daemons still up. */
interface LiveDaemon {
  killNow(): void;
}
const live = new Set<LiveDaemon>();
let hooked = false;

/**
 * A runner that exits, or gets SIGINT/SIGTERM, without calling stop() still takes its daemons
 * with it (they run detached, in their own process group, so nothing else would). A SIGKILLed
 * runner cannot clean up; its daemons are left to the OS.
 */
function hookRunnerExit() {
  if (hooked) return;
  hooked = true;
  const killAll = () => {
    for (const d of [...live]) d.killNow();
  };
  process.on("exit", killAll);
  for (const sig of ["SIGINT", "SIGTERM"] as const) {
    const onSignal = () => {
      killAll();
      process.off(sig, onSignal);
      process.kill(process.pid, sig); // then whatever the runner would have done
    };
    process.on(sig, onSignal);
  }
}

/** The spawned daemon: its process group, exit state and log. */
function spawnDaemon(bin: string, env: NodeJS.ProcessEnv, logPath: string) {
  const out = openSync(logPath, "w");
  let proc: ChildProcess;
  try {
    // detached: its own process group, so stop() can end Core and every child it started.
    proc = spawn(bin, [], { env, stdio: ["ignore", out, out], detached: true, windowsHide: true });
  } finally {
    closeSync(out); // the child has its own copy
  }
  let spawnError: Error | undefined;
  proc.on("error", (e) => { spawnError = e; });
  const exitedP = new Promise<void>((r) => proc.once("exit", () => { r(); }));
  const pid = proc.pid ?? -1;
  const exited = () => proc.exitCode !== null || proc.signalCode !== null || spawnError !== undefined;
  /** The daemon and its children: the process group on POSIX, the process tree on Windows. */
  const signal = (sig: NodeJS.Signals) => {
    if (pid <= 0) return;
    try {
      if (process.platform === "win32") {
        if (sig === "SIGKILL") spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
        else proc.kill(sig);
      } else {
        process.kill(-pid, sig);
      }
    } catch {
      // the group is already gone
    }
  };
  const waitExit = (ms: number) => Promise.race([exitedP.then(() => true), sleep(ms).then(() => exited())]);
  return {
    pid,
    exited,
    why: () => (spawnError ? `jarvisd could not start: ${spawnError.message}` : `jarvisd exited at start (exit code ${String(proc.exitCode ?? proc.signalCode)})`),
    signal,
    waitExit,
    /** SIGTERM, a grace period, SIGKILL; resolves once the daemon has exited and its group is gone. */
    async end() {
      if (!exited()) {
        signal("SIGTERM");
        if (!(await waitExit(HARNESS.stop_grace_ms))) {
          signal("SIGKILL");
          await waitExit(HARNESS.stop_grace_ms);
        }
      }
      signal("SIGKILL"); // a child that ignored SIGTERM
    },
  };
}

export async function startJarvisd(opts: JarvisdOpts = {}): Promise<Jarvisd> {
  const bin = opts.bin ?? jarvisdPath();
  if (!existsSync(bin)) throw new Error(`jarvisd not built at ${bin} (set JARVISD or build the daemon)`);
  const home = mkdtempSync(join(tmpdir(), "cindro-contract-"));
  const cfg = join(home, ".config", "jarvis");
  mkdirSync(cfg, { recursive: true });
  mkdirSync(join(home, "run"), { mode: 0o700 });
  const [controlPort, devicePort] = [await freePort(), await freePort()];
  writeFileSync(join(cfg, "config.toml"), `let_jarvis_use_computer = false\n[ports]\ncontrol = ${String(controlPort)}\ndevice = ${String(devicePort)}\n`);
  const env = daemonEnv(home, { ...(opts.mockBrain ? { JARVIS_API_BASE_URL: opts.mockBrain.baseUrl } : {}), ...opts.env });
  const logPath = join(home, "jarvisd.log");
  const removeHome = () => { rmSync(home, { recursive: true, force: true, maxRetries: 5 }); };
  hookRunnerExit();
  const d = spawnDaemon(bin, env, logPath);
  const entry: LiveDaemon = {
    killNow: () => {
      d.signal("SIGKILL");
      removeHome();
    },
  };
  live.add(entry);

  const adminPath = join(cfg, "admin", "admin_token");
  const enginePath = join(cfg, "control_token");
  const polls = HARNESS.startup_limit_ms / HARNESS.poll_ms;
  const limit = `${String(HARNESS.startup_limit_ms / 1000)} s`;
  const fail = async (why: string): Promise<never> => {
    await d.end();
    const log = readFileSync(logPath, "utf8").slice(-4000);
    live.delete(entry);
    removeHome();
    throw new Error(`${why}:\n${log}`);
  };
  // A loaded CI box can take well over 10 s to bring jarvisd up; one that died says so at once.
  for (let i = 0; i < polls && !(existsSync(adminPath) && existsSync(enginePath)); i++) {
    if (d.exited()) {
      await sleep(HARNESS.poll_ms); // let its last output reach the log
      await fail(d.why());
    }
    await sleep(HARNESS.poll_ms);
  }
  if (!existsSync(adminPath) || !existsSync(enginePath)) await fail(`jarvisd did not write its control keys within ${limit}`);
  // The keys are written before the control socket listens.
  for (let i = 0; i < polls && !(await listening(controlPort)); i++) {
    if (d.exited()) await fail(d.why());
    await sleep(HARNESS.poll_ms);
  }
  if (!(await listening(controlPort))) await fail(`jarvisd did not listen on ${String(controlPort)} within ${limit}`);
  const stop = async () => {
    await d.end();
    live.delete(entry);
    removeHome();
  };
  return {
    url: `ws://127.0.0.1:${String(controlPort)}/control/ws`,
    controlPort,
    devicePort,
    adminToken: readFileSync(adminPath, "utf8").trim(),
    engineToken: readFileSync(enginePath, "utf8").trim(),
    home,
    pid: d.pid,
    log: () => readFileSync(logPath, "utf8"),
    stop,
  };
}
