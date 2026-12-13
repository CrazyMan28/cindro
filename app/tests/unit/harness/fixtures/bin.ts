/** Helpers for the harness's unit tests: a `jarvisd` that runs the fake daemon (POSIX sh). */
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export const FAKE_JARVISD = resolve(import.meta.dirname, "fake-jarvisd.ts");

/**
 * A temp dir with an executable `jarvisd` in it that runs the fake daemon on this Node. `env`
 * is baked into the script, for callers that cannot pass startJarvisd({env}) (a CLI).
 */
export function fakeJarvisdDir(env: Record<string, string> = {}): { dir: string; bin: string } {
  const dir = mkdtempSync(join(tmpdir(), "cindro-fakejd-"));
  const bin = join(dir, "jarvisd");
  const exports = Object.entries(env).map(([k, v]) => `export ${k}='${v.replace(/'/g, `'\\''`)}'\n`).join("");
  writeFileSync(bin, `#!/bin/sh\n${exports}exec "${process.execPath}" "${FAKE_JARVISD}"\n`);
  chmodSync(bin, 0o755);
  return { dir, bin };
}

/** A report the fake daemon wrote into FAKE_JARVISD_OUT, or undefined. */
export function report(dir: string, name: string): unknown {
  const p = join(dir, name);
  return existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as unknown) : undefined;
}

/** Runs `fn` with these variables set in this process's env, then puts the env back. */
export async function withEnv<T>(vars: Record<string, string>, fn: () => Promise<T>): Promise<T> {
  const before = new Map(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  try {
    return await fn();
  } finally {
    for (const [k, v] of before) {
      if (v === undefined) Reflect.deleteProperty(process.env, k);
      else process.env[k] = v;
    }
  }
}

export const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
