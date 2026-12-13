/**
 * `bun run verify:android`: builds the debug APK when the branch touches Android (see
 * tools/android-verify.ts for the rules). Compares against VERIFY_ANDROID_BASE (default
 * feat/react-app, else origin/feat/react-app) plus uncommitted and untracked files.
 *
 * VERIFY_ANDROID_TARGETS picks the ABIs (default "aarch64 x86_64", the same as CI).
 */
import { execFileSync, spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { decideAndroidVerify, findAndroidToolchain } from "./android-verify.ts";

function git(args: string[]): string | undefined {
  try {
    return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return undefined;
  }
}

function changedFiles(): string[] {
  const root = git(["rev-parse", "--show-toplevel"])?.trim();
  const bases = process.env.VERIFY_ANDROID_BASE
    ? [process.env.VERIFY_ANDROID_BASE]
    : ["feat/react-app", "origin/feat/react-app"];
  const base = bases.map((b) => git(["merge-base", "HEAD", b])?.trim()).find((sha) => sha);
  if (root === undefined || base === undefined) {
    // No base to compare with: treat everything under app/src-tauri as changed.
    return ["app/src-tauri/"];
  }
  const lines = (out: string | undefined) => (out ?? "").split("\n").filter((l) => l !== "");
  return [
    ...lines(git(["-C", root, "diff", "--name-only", base])),
    ...lines(git(["-C", root, "ls-files", "--others", "--exclude-standard"])),
  ];
}

const listDir = (dir: string): string[] => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

const toolchain = findAndroidToolchain(process.env, listDir);
const decision = decideAndroidVerify({
  mode: process.env.VERIFY_ANDROID,
  changedFiles: changedFiles(),
  toolchain,
});

if (decision.action === "skip") {
  console.log(`verify:android: skipped: ${decision.reason}`);
  process.exit(0);
}
if (decision.action === "fail") {
  console.error(`verify:android: ${decision.reason}`);
  process.exit(1);
}

const targets = (process.env.VERIFY_ANDROID_TARGETS ?? "aarch64 x86_64").split(/\s+/).filter(Boolean);
const args = ["run", "tauri", "android", "build", "--debug", "--apk", ...targets.flatMap((t) => ["--target", t])];
console.log(`verify:android: bun ${args.join(" ")}`);
const result = spawnSync("bun", args, {
  stdio: "inherit",
  env: { ...process.env, ANDROID_HOME: toolchain.sdk, NDK_HOME: toolchain.ndk },
});
process.exit(result.status ?? 1);
