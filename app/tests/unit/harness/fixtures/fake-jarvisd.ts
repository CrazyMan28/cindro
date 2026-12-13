/**
 * A stand-in jarvisd for the harness's own unit tests (run by Node, types stripped). It does
 * what the harness relies on, in jarvisd's order: read `config.toml`, write the two key files,
 * then listen on the control port and answer `ping` for the admin key. It also lets a test
 * look inside: its environment, what `claude`/`codex` resolve to, a child process.
 *
 * Settings come through the env the harness passes on (`startJarvisd({env})`):
 * - FAKE_JARVISD_OUT: a dir outside HOME where it writes env.json, clis.json, child.json.
 * - FAKE_JARVISD_MODE: "serve" (default), "exit" (dies at start with code 3),
 *   "ignore-term" (serves, and ignores SIGTERM), "stay" (keeps running when its control port
 *   is taken; jarvisd itself exits 1).
 * - FAKE_JARVISD_REPLIES: JSON {method: result | {error:{code,message}} | "silent"}.
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { WebSocketServer } from "ws";

const mode = process.env.FAKE_JARVISD_MODE ?? "serve";
const home = process.env.HOME ?? "";
const cfg = process.env.JARVIS_CONFIG_DIR ?? join(home, ".config", "jarvis");
const out = process.env.FAKE_JARVISD_OUT;
const report = (name: string, data: unknown) => {
  if (out) writeFileSync(join(out, name), JSON.stringify(data));
};

report("env.json", process.env);
// What a CLI brain would launch: each model CLI by name on PATH, the way Core does.
report(
  "clis.json",
  Object.fromEntries(
    ["claude", "codex"].map((c) => {
      const r = spawnSync(c, ["--version"], { encoding: "utf8", timeout: 5_000 });
      const err = r.error as NodeJS.ErrnoException | undefined;
      return [c, { status: r.status, error: err?.code ?? null, stdout: r.stdout, stderr: r.stderr }];
    }),
  ),
);

if (mode === "exit") {
  console.error("boom: config is broken");
  process.exit(3);
}

const toml = readFileSync(join(cfg, "config.toml"), "utf8");
const control = Number(/control\s*=\s*(\d+)/.exec(toml)?.[1] ?? "0");

// A child of the daemon (Core runs brains, MCP servers and workers as children).
const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
report("child.json", { pid: child.pid });

const admin = `fake-admin-${String(process.pid)}`;
mkdirSync(join(cfg, "admin"), { recursive: true });
writeFileSync(join(cfg, "admin", "admin_token"), admin);
writeFileSync(join(cfg, "control_token"), "fake-engine");

if (mode === "ignore-term") {
  process.on("SIGTERM", () => {
    console.log("fake jarvisd: ignoring SIGTERM");
  });
}

const replies = JSON.parse(process.env.FAKE_JARVISD_REPLIES ?? "{}") as Record<string, unknown>;
const wss = new WebSocketServer({ host: "127.0.0.1", port: control });
wss.on("error", () => {
  console.error(`jarvisd: failed to listen on 127.0.0.1:${String(control)}: The bound address is already in use`);
  if (mode === "stay") setInterval(() => undefined, 1000);
  else process.exit(1);
});
wss.on("listening", () => {
  console.log(`jarvisd: control WS listening on ws://127.0.0.1:${String(control)}/control/ws`);
});
wss.on("connection", (ws, req) => {
  if (new URL(req.url ?? "/", "ws://x").searchParams.get("token") !== admin) {
    ws.close(1008, "unauthorized");
    return;
  }
  ws.on("message", (raw: Buffer) => {
    const f = JSON.parse(raw.toString("utf8")) as { id?: number; method?: string };
    const method = f.method ?? "";
    const r = method === "ping" && !(method in replies) ? { pong: true } : replies[method];
    if (r === "silent") return;
    if (r === undefined) {
      ws.send(JSON.stringify({ v: 1, id: f.id, ok: false, error: { code: "unknown_method", message: method } }));
    } else if (r && typeof r === "object" && "error" in r) {
      ws.send(JSON.stringify({ v: 1, id: f.id, ok: false, error: r.error }));
    } else {
      ws.send(JSON.stringify({ v: 1, id: f.id, ok: true, result: r }));
    }
  });
});
