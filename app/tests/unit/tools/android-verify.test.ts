import { describe, expect, it } from "vitest";
import {
  decideAndroidVerify,
  findAndroidToolchain,
  touchesAndroid,
} from "../../../tools/android-verify.ts";

const toolchain = { sdk: "/opt/android-sdk", ndk: "/opt/android-sdk/ndk/27.2.12479018" };
const noToolchain = { sdk: undefined, ndk: undefined };

describe("touchesAndroid", () => {
  it("counts the Tauri shell, its Rust code and the generated Android project", () => {
    expect(touchesAndroid(["app/src-tauri/gen/android/app/build.gradle.kts"])).toBe(true);
    expect(touchesAndroid(["app/src-tauri/src/lib.rs"])).toBe(true);
    expect(touchesAndroid(["app/src-tauri/Cargo.lock"])).toBe(true);
    expect(touchesAndroid(["app/plugins/tauri-plugin-cindro-push/android/src/Push.kt"])).toBe(true);
  });

  it("ignores web-only, docs and desktop-only test changes", () => {
    expect(touchesAndroid(["app/src/app.tsx", "app/docs/PLAN.md", "core/src/x.cpp"])).toBe(false);
    expect(touchesAndroid(["app/src-tauri/tests/selftest.rs"])).toBe(false);
  });
});

describe("decideAndroidVerify", () => {
  it("skips when the branch does not touch Android", () => {
    const d = decideAndroidVerify({ mode: undefined, changedFiles: ["app/src/app.tsx"], toolchain });
    expect(d.action).toBe("skip");
  });

  it("runs when the branch touches Android and the SDK and NDK are present", () => {
    const d = decideAndroidVerify({
      mode: undefined,
      changedFiles: ["app/src-tauri/gen/android/app/build.gradle.kts"],
      toolchain,
    });
    expect(d).toEqual({ action: "run" });
  });

  it("skips with a message naming the missing variables when the toolchain is absent", () => {
    const d = decideAndroidVerify({
      mode: undefined,
      changedFiles: ["app/src-tauri/src/lib.rs"],
      toolchain: noToolchain,
    });
    expect(d.action).toBe("skip");
    expect(d.action === "skip" && d.reason).toMatch(/ANDROID_HOME/);
    expect(d.action === "skip" && d.reason).toMatch(/NDK_HOME/);
  });

  it("VERIFY_ANDROID=1 forces the build and fails loudly without a toolchain", () => {
    expect(decideAndroidVerify({ mode: "1", changedFiles: [], toolchain })).toEqual({ action: "run" });
    expect(decideAndroidVerify({ mode: "1", changedFiles: [], toolchain: noToolchain }).action).toBe("fail");
  });

  it("VERIFY_ANDROID=0 skips even when Android is touched", () => {
    const d = decideAndroidVerify({ mode: "0", changedFiles: ["app/src-tauri/src/lib.rs"], toolchain });
    expect(d.action).toBe("skip");
  });
});

describe("findAndroidToolchain", () => {
  it("prefers ANDROID_HOME and NDK_HOME", () => {
    expect(
      findAndroidToolchain({ ANDROID_HOME: "/sdk", NDK_HOME: "/ndk" }, () => []),
    ).toEqual({ sdk: "/sdk", ndk: "/ndk" });
  });

  it("falls back to ANDROID_SDK_ROOT and the newest NDK under <sdk>/ndk", () => {
    const list = (dir: string) => (dir === "/sdk/ndk" ? ["26.1.10909125", "27.2.12479018"] : []);
    expect(findAndroidToolchain({ ANDROID_SDK_ROOT: "/sdk" }, list)).toEqual({
      sdk: "/sdk",
      ndk: "/sdk/ndk/27.2.12479018",
    });
  });

  it("reports nothing when no SDK is configured", () => {
    expect(findAndroidToolchain({}, () => [])).toEqual({ sdk: undefined, ndk: undefined });
  });
});
