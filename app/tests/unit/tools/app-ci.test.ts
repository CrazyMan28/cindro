/**
 * Guards for .github/workflows/app-ci.yml. CI only runs once pushed, so these keep the
 * settings the F01 review fixed from drifting back.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

interface Step {
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
  env?: Record<string, unknown>;
  if?: string;
}
interface Job {
  name?: string;
  if?: string;
  needs?: string[];
  steps: Step[];
}
interface Workflow {
  on: { push: { branches: string[]; paths: string[] }; pull_request: { paths: string[] } };
  concurrency: { group: string };
  env: Record<string, string>;
  jobs: Record<string, Job>;
}

const text = readFileSync(new URL("../../../../.github/workflows/app-ci.yml", import.meta.url), "utf8");
const wf = parse(text) as Workflow;
const jobs = Object.entries(wf.jobs);
const steps = (id: string) => wf.jobs[id]?.steps ?? [];
const allSteps = jobs.flatMap(([, job]) => job.steps);

describe("app-ci jobs", () => {
  it("uses the ARCHITECTURE §12 job ids", () => {
    expect(Object.keys(wf.jobs)).toEqual([
      "app-lint",
      "app-unit",
      "app-e2e-fake",
      "app-rust",
      "app-contract",
      "app-desktop-linux",
      "app-desktop-windows",
      "app-android",
    ]);
  });

  it("runs once per commit: push only on feat/react-app, one concurrency group per branch", () => {
    expect(wf.on.push.branches).toEqual(["feat/react-app"]);
    expect(wf.concurrency.group).toBe("app-ci-${{ github.head_ref || github.ref_name }}");
  });

  it("builds installers only for same-repo PRs, manual runs and feat/react-app", () => {
    for (const id of ["app-desktop-linux", "app-desktop-windows", "app-android"]) {
      expect(wf.jobs[id]?.if).toBe(
        "(github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository)" +
          " || github.event_name == 'workflow_dispatch' || github.ref == 'refs/heads/feat/react-app'",
      );
    }
  });

  it("does not repeat CI=true, which Actions already sets", () => {
    expect(allSteps.some((s) => s.env && "CI" in s.env)).toBe(false);
  });
});

describe("supply chain", () => {
  it("pins every third-party action to a full commit SHA", () => {
    const thirdParty = allSteps
      .map((s) => s.uses)
      .filter((u): u is string => u !== undefined && !u.startsWith("actions/"));
    expect(thirdParty.length).toBeGreaterThan(0);
    for (const uses of thirdParty) expect(uses).toMatch(/@[0-9a-f]{40}$/);
  });

  it("does not leave the token in .git/config", () => {
    const checkouts = allSteps.filter((s) => s.uses?.startsWith("actions/checkout@"));
    expect(checkouts.length).toBe(jobs.length);
    for (const s of checkouts) expect(s.with?.["persist-credentials"]).toBe(false);
  });

  it("pins Bun", () => {
    expect(wf.env.BUN_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    for (const s of allSteps.filter((x) => x.uses?.startsWith("oven-sh/setup-bun@"))) {
      expect(s.with?.["bun-version"]).toBe("${{ env.BUN_VERSION }}");
    }
  });
});

describe("caches", () => {
  it("saves Rust caches only from feat/react-app", () => {
    const rustCaches = allSteps.filter((s) => s.uses?.startsWith("Swatinem/rust-cache@"));
    expect(rustCaches.length).toBe(5);
    for (const s of rustCaches) expect(s.with?.["save-if"]).toBe("${{ github.ref == 'refs/heads/feat/react-app' }}");
  });

  it("app-contract restores the Rust cache with the same pinned action as app-rust", () => {
    const cache = (id: string) => steps(id).find((s) => s.uses?.startsWith("Swatinem/rust-cache@"));
    expect(cache("app-contract")?.uses).toBe(cache("app-rust")?.uses);
    expect(cache("app-contract")?.with?.workspaces).toBe("app/src-tauri -> target");
  });

  it("caches Bun installs keyed on the lockfile", () => {
    const bunCaches = allSteps.filter(
      (s) => s.uses?.startsWith("actions/cache@") && s.with?.path === "~/.bun/install/cache",
    );
    expect(bunCaches.length).toBe(jobs.filter(([, j]) => j.steps.some((s) => s.run?.includes("bun install"))).length);
    for (const s of bunCaches) expect(s.with?.key).toContain("hashFiles('app/bun.lock')");
  });

  it("caches the Playwright browsers in the e2e job", () => {
    expect(
      steps("app-e2e-fake").some((s) => s.uses?.startsWith("actions/cache@") && s.with?.path === "~/.cache/ms-playwright"),
    ).toBe(true);
  });
});

describe("gates", () => {
  it("app-lint checks the method inventory against Core", () => {
    expect(steps("app-lint").some((s) => s.run?.includes("bun tools/method-inventory.ts"))).toBe(true);
  });

  it("app-rust's clippy also compiles the live contract test", () => {
    const clippy = steps("app-rust").find((s) => s.run?.includes("cargo clippy"));
    expect(clippy?.run).toContain("--all-targets");
    expect(clippy?.run).toContain("--features contract");
    expect(clippy?.run).toContain("-D warnings");
  });

  it("a Core or daemon change re-runs the workflow (app-contract builds jarvisd)", () => {
    for (const paths of [wf.on.push.paths, wf.on.pull_request.paths]) {
      expect(paths).toEqual(expect.arrayContaining(["app/**", ".github/workflows/app-ci.yml", "daemon/**", "core/**"]));
    }
  });
});

describe("live contract (ARCHITECTURE §10.2, §12)", () => {
  const job = () => wf.jobs["app-contract"] as (Job & { container?: { image?: string } }) | undefined;

  it("builds jarvisd from this commit in the Fedora image linux-ci uses", () => {
    expect(job()?.container?.image).toBe("fedora:44");
    const build = steps("app-contract").find((s) => s.run?.includes("--target jarvisd"));
    expect(build?.run).toContain("cmake -S . -B build -G Ninja");
  });

  it("uploads the kept jarvisd logs when a live test fails", () => {
    const upload = steps("app-contract").find((s) => s.uses?.startsWith("actions/upload-artifact@"));
    expect(upload?.if).toBe("failure()");
    expect(upload?.with?.path).toBe("app/test-results");
  });

  it("runs the TS and Rust contract suites against that jarvisd", () => {
    const runs = steps("app-contract").map((s) => s.run ?? "");
    const ts = runs.find((r) => r.includes("bun run test:contract"));
    const rust = runs.find((r) => r.includes("--test contract"));
    for (const r of [ts, rust]) expect(r).toContain('JARVISD="$GITHUB_WORKSPACE/build/daemon/jarvisd"');
    expect(rust).toContain("--features contract");
    expect(rust).toContain("--locked");
  });
});

describe("installers", () => {
  it("builds the desktop installers with the preview identity", () => {
    for (const id of ["app-desktop-linux", "app-desktop-windows"]) {
      const build = steps(id).find((s) => s.run?.includes("tauri build"));
      expect(build?.run).toContain("--config src-tauri/tauri.preview.conf.json");
      const selftest = steps(id).find((s) => s.run?.includes("--selftest"));
      expect(selftest?.run).toContain("cindro-preview");
    }
  });

  it("installs the SDK 37 platform under its real package id", () => {
    const ndk = steps("app-android").find((s) => s.run?.includes("sdkmanager"));
    expect(ndk?.run).toContain('"platforms;android-37.0"');
    expect(ndk?.run).not.toMatch(/"platforms;android-37"/);
  });

  it("caches Gradle and validates the committed wrapper jar", () => {
    const gradle = steps("app-android").find((s) => s.uses?.startsWith("gradle/actions/setup-gradle@"));
    expect(gradle?.with?.["validate-wrappers"]).toBe(true);
    expect(gradle?.with?.["cache-read-only"]).toBe("${{ github.ref != 'refs/heads/feat/react-app' }}");
  });

  it("signs the debug APK with a stable key when the repo provides one", () => {
    const key = steps("app-android").find((s) => s.env && "DEBUG_KEYSTORE_BASE64" in s.env);
    expect(key?.env?.DEBUG_KEYSTORE_BASE64).toBe("${{ secrets.ANDROID_DEBUG_KEYSTORE_BASE64 }}");
    expect(key?.run).toContain("$HOME/.android/debug.keystore");
  });
});

describe("live single instance (PLAN F11)", () => {
  const runs = () => steps("app-rust").map((s) => ({ run: s.run ?? "", if: s.if }));

  it("launches the app twice on Linux (under a virtual display) and on Windows", () => {
    const linux = runs().find((s) => s.run.includes("--test desktop_live") && s.if === "runner.os == 'Linux'");
    const windows = runs().find((s) => s.run.includes("--test desktop_live") && s.if === "runner.os == 'Windows'");
    expect(linux?.run).toContain("xvfb-run -a cargo test --locked --features desktop-live --test desktop_live");
    expect(windows?.run).toContain("cargo test --locked --features desktop-live --test desktop_live");
  });

  it("lints the live test too", () => {
    expect(runs().some((s) => s.run.includes("cargo clippy --all-targets --features contract,desktop-live --locked -- -D warnings"))).toBe(true);
  });
});

describe("live selftest (N.daemon-connect-local)", () => {
  it("app-contract runs the built binary's --selftest against the harness jarvisd", () => {
    const runs = steps("app-contract").map((s) => s.run ?? "");
    const live = runs.find((r) => r.includes("the_built_binary_selftest_reaches_the_harness_jarvisd"));
    expect(live).toContain('JARVISD="$GITHUB_WORKSPACE/build/daemon/jarvisd" cargo test --locked --features contract --test contract');
    expect(live).toContain("--exact");
    // The general contract step skips it, so it runs once, as its own step.
    const general = runs.find((r) => r.includes("--test contract") && r !== live);
    expect(general).toContain("--skip the_built_binary_selftest_reaches_the_harness_jarvisd");
  });
});

describe("generated tokens", () => {
  it("app-lint fails when src/design/tokens.{ts,css} drift from design/tokens.json", () => {
    const pkg = JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts["tokens:check"]).toBe("bun design/gen_tokens.ts --check");
    expect(steps("app-lint").map((s) => s.run)).toContain("bun run tokens:check");
  });
});
