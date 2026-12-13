/**
 * Guards for .github/workflows/app-nightly.yml (ARCHITECTURE §12): the cassette drift job
 * re-records from a jarvisd built from the commit, and keeps the same supply-chain rules as
 * app-ci.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

interface Step {
  uses?: string;
  run?: string;
  if?: string;
  with?: Record<string, unknown>;
}
interface Workflow {
  on: { schedule?: { cron: string }[]; workflow_dispatch?: unknown };
  env: Record<string, string>;
  jobs: Record<string, { container?: { image?: string }; steps: Step[] }>;
}

const wf = parse(readFileSync(new URL("../../../../.github/workflows/app-nightly.yml", import.meta.url), "utf8")) as Workflow;
const ci = parse(readFileSync(new URL("../../../../.github/workflows/app-ci.yml", import.meta.url), "utf8")) as Workflow;
const steps = wf.jobs["app-cassette-drift"]?.steps ?? [];

describe("app-nightly", () => {
  it("runs app-cassette-drift every night and on demand", () => {
    expect(Object.keys(wf.jobs)).toEqual(["app-cassette-drift"]);
    expect(wf.on.schedule?.length).toBe(1);
    expect(wf.on).toHaveProperty("workflow_dispatch");
  });

  it("builds jarvisd in the app-contract image and re-records against it", () => {
    expect(wf.jobs["app-cassette-drift"]?.container?.image).toBe(ci.jobs["app-contract"]?.container?.image);
    expect(steps.some((s) => s.run?.includes("--target jarvisd"))).toBe(true);
    const drift = steps.find((s) => s.run?.includes("bun run cassettes:drift"));
    expect(drift?.run).toContain('JARVISD="$GITHUB_WORKSPACE/build/daemon/jarvisd"');
  });

  it("keeps the fresh cassette when it fails", () => {
    const upload = steps.find((s) => s.uses?.startsWith("actions/upload-artifact@"));
    expect(upload?.if).toBe("failure()");
    expect(upload?.with?.path).toBe("app/test-results");
  });

  it("pins third-party actions and Bun like app-ci, and leaves no token in .git/config", () => {
    for (const s of steps.filter((x) => x.uses && !x.uses.startsWith("actions/"))) expect(s.uses).toMatch(/@[0-9a-f]{40}$/);
    expect(wf.env.BUN_VERSION).toBe(ci.env.BUN_VERSION);
    for (const s of steps.filter((x) => x.uses?.startsWith("actions/checkout@"))) expect(s.with?.["persist-credentials"]).toBe(false);
  });
});
