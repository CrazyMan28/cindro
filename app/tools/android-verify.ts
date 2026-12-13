/**
 * The Android layer of `bun run verify` (PLAN §2 step 6: "plus android when the unit touches
 * it"). `tools/verify-android.ts` runs it; the decision lives here so it can be unit-tested.
 *
 * VERIFY_ANDROID=1 always builds (and fails without a toolchain), VERIFY_ANDROID=0 never does,
 * and by default the debug APK is built when the branch touches the Tauri shell or the
 * Android project and an SDK and NDK are available.
 */

export interface AndroidToolchain {
  sdk: string | undefined;
  ndk: string | undefined;
}

export type AndroidVerifyDecision =
  | { action: "run" }
  | { action: "skip"; reason: string }
  | { action: "fail"; reason: string };

/** Paths (repo-relative) that end up in the APK or decide how it is built. */
export function touchesAndroid(changedFiles: readonly string[]): boolean {
  return changedFiles.some(
    (path) =>
      (path.startsWith("app/src-tauri/") &&
        !path.startsWith("app/src-tauri/tests/") &&
        !path.startsWith("app/src-tauri/target/")) ||
      path.startsWith("app/plugins/"),
  );
}

function missing(toolchain: AndroidToolchain): string | undefined {
  const names = [
    toolchain.sdk === undefined ? "ANDROID_HOME (the Android SDK)" : undefined,
    toolchain.ndk === undefined ? "NDK_HOME (the Android NDK)" : undefined,
  ].filter((n): n is string => n !== undefined);
  if (names.length === 0) return undefined;
  return `${names.join(" and ")} ${names.length > 1 ? "are" : "is"} not set`;
}

export function decideAndroidVerify(input: {
  mode: string | undefined;
  changedFiles: readonly string[];
  toolchain: AndroidToolchain;
}): AndroidVerifyDecision {
  const absent = missing(input.toolchain);
  if (input.mode === "0") {
    return { action: "skip", reason: "VERIFY_ANDROID=0" };
  }
  if (input.mode === "1") {
    return absent === undefined
      ? { action: "run" }
      : { action: "fail", reason: `VERIFY_ANDROID=1 but ${absent}` };
  }
  if (!touchesAndroid(input.changedFiles)) {
    return {
      action: "skip",
      reason: "this branch does not touch app/src-tauri or app/plugins (VERIFY_ANDROID=1 forces the build)",
    };
  }
  if (absent !== undefined) {
    return {
      action: "skip",
      reason:
        `this branch touches Android, but ${absent}. ` +
        "Set them and re-run, or VERIFY_ANDROID=1 to make a missing toolchain an error.",
    };
  }
  return { action: "run" };
}

function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** ANDROID_HOME / ANDROID_SDK_ROOT, and NDK_HOME or else the newest `<sdk>/ndk/<version>`. */
export function findAndroidToolchain(
  env: Readonly<Record<string, string | undefined>>,
  listDir: (dir: string) => readonly string[],
): AndroidToolchain {
  const sdk = env.ANDROID_HOME || env.ANDROID_SDK_ROOT || undefined;
  let ndk = env.NDK_HOME || undefined;
  if (ndk === undefined && sdk !== undefined) {
    const newest = listDir(`${sdk}/ndk`)
      .filter((v) => /^\d+(\.\d+)*$/.test(v))
      .sort(compareVersions)
      .at(-1);
    ndk = newest === undefined ? undefined : `${sdk}/ndk/${newest}`;
  }
  return { sdk, ndk };
}
