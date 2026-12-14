/**
 * F07 review: the live harness starts jarvisd from an allowlisted environment. The runner's
 * keys, tokens and model-CLI settings never reach the daemon, and a job worker cannot launch a
 * real `claude` or `codex` (no paid model calls from a test). Checked with a fake jarvisd that
 * reports the env it got and what the model CLIs resolve to.
 */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startJarvisd } from "../../contract/harness/jarvisd";
import { fakeJarvisdDir, report, withEnv } from "./fixtures/bin";

const dirs: string[] = [];
const tmp = (prefix: string) => {
  const d = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** Starts the fake daemon in "exit" mode: it reports, then dies at start (the harness rejects). */
async function envOfDaemon(extra: Record<string, string> = {}) {
  const fake = fakeJarvisdDir();
  dirs.push(fake.dir);
  const out = tmp("cindro-fakeout-");
  await expect(startJarvisd({ bin: fake.bin, env: { FAKE_JARVISD_OUT: out, FAKE_JARVISD_MODE: "exit", ...extra } })).rejects.toThrow(/exit/);
  const env = report(out, "env.json") as Record<string, string> | undefined;
  const clis = report(out, "clis.json") as Record<string, { status: number | null; stdout: string }> | undefined;
  if (!env || !clis) throw new Error("the fake daemon wrote no report");
  return { env, clis };
}

const PLANTED: Record<string, string> = {
  ANTHROPIC_API_KEY: "sk-ant-planted-1",
  ANTHROPIC_BASE_URL: "https://planted.invalid",
  OPENAI_API_KEY: "sk-planted-2",
  CLAUDE_CODE_OAUTH_TOKEN: "planted-3",
  CLAUDECODE: "1",
  CODEX_HOME: "/planted/codex",
  GEMINI_API_KEY: "planted-4",
  MISTRAL_API_KEY: "planted-5",
  GH_TOKEN: "ghp_planted6",
  GITHUB_TOKEN: "planted-7",
  AWS_SECRET_ACCESS_KEY: "planted-8",
  SOME_SERVICE_TOKEN: "planted-9",
  DB_PASSWORD: "planted-10",
  HTTPS_PROXY: "http://planted.invalid:1",
  XDG_CONFIG_HOME: "/planted/xdg",
  PYTHONPATH: "/planted/py",
};

describe.skipIf(process.platform === "win32")("the daemon's environment", () => {
  it("is an allowlist: no keys, tokens, proxies or model-CLI settings from the runner reach jarvisd", async () => {
    const { env } = await withEnv({ ...PLANTED, LANG: "C.UTF-8", TZ: "UTC", LC_ALL: "C.UTF-8" }, () => envOfDaemon());
    for (const k of Object.keys(PLANTED)) expect(env, k).not.toHaveProperty(k);
    expect(JSON.stringify(env)).not.toMatch(/planted/i);
    expect(env).toMatchObject({ LANG: "C.UTF-8", TZ: "UTC", LC_ALL: "C.UTF-8", QT_QPA_PLATFORM: "offscreen" });
    expect(env.PATH).toBeTruthy();
  });

  it("sets HOME, XDG_RUNTIME_DIR, the heartbeat and JARVIS_CONFIG_DIR (Core ignores $HOME on Windows)", async () => {
    const { env } = await withEnv({ JARVIS_CONFIG_DIR: "/planted/cfg" }, () => envOfDaemon());
    const home = env.HOME ?? "";
    expect(home).toContain("cindro-contract-");
    expect(env.XDG_RUNTIME_DIR).toBe(join(home, "run"));
    expect(env.JARVIS_CONFIG_DIR).toBe(join(home, ".config", "jarvis"));
    expect(env.JARVIS_DEVICE_HEARTBEAT_MS).toBe("1000");
  });

  it("passes the caller's own env through", async () => {
    const { env } = await envOfDaemon({ CINDRO_TEST_FLAG: "yes" });
    expect(env.CINDRO_TEST_FLAG).toBe("yes");
  });

  it("a job worker cannot launch a real model CLI: claude and codex on the runner's PATH are out of reach", async () => {
    const real = tmp("cindro-realcli-");
    const marker = join(real, "ran");
    mkdirSync(join(real, "bin"));
    for (const cli of ["claude", "codex"]) {
      const p = join(real, "bin", cli);
      writeFileSync(p, `#!/bin/sh\necho ${cli} >> "${marker}"\necho real-${cli}\n`);
      chmodSync(p, 0o755);
    }
    const { clis } = await withEnv({ PATH: `${join(real, "bin")}${delimiter}${process.env.PATH ?? ""}` }, () => envOfDaemon());
    expect(existsSync(marker)).toBe(false);
    for (const cli of ["claude", "codex"]) {
      expect(clis[cli]?.stdout ?? "").not.toContain(`real-${cli}`);
      expect(clis[cli]?.status).not.toBe(0);
    }
  });
});
