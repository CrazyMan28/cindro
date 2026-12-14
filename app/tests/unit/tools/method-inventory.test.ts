import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkRegistry, coreGaps, coreMethods } from "../../../tools/method-inventory";
import "../../../src/protocol/contractA/methods/core";
import { methodNames } from "../../../src/protocol/contractA/registry";

const repo = join(import.meta.dirname, "../../../..");

describe("method inventory (ARCHITECTURE 4.1)", () => {
  it("finds Core's dispatch methods in daemon/src", () => {
    const m = coreMethods(repo);
    expect(m.has("ping")).toBe(true);
    expect(m.has("status.get")).toBe(true);
    expect(m.has("session.subscribe")).toBe(true);
    expect(m.size).toBeGreaterThan(200);
  });

  it("counts the methods Core routes by a set in an is…Method check (S11: onboarding.card)", () => {
    const m = coreMethods(repo);
    expect(m.has("onboarding.card")).toBe(true);
    expect(m.has("onboarding.answer")).toBe(true);
  });

  it("flags app methods Core does not handle, unless FEATURES.md lists them as Core gaps", () => {
    const core = new Set(["ping", "status.get"]);
    expect(checkRegistry(["ping", "made.up"], core, new Set())).toEqual(["made.up"]);
    expect(checkRegistry(["ping", "made.up"], core, new Set(["made.up"]))).toEqual([]);
  });

  it("the app registry passes against the real daemon", () => {
    expect(checkRegistry(methodNames().filter((n) => !n.startsWith("test.")), coreMethods(repo), coreGaps(repo))).toEqual([]);
  });

  describe("the CLI (`bun tools/method-inventory.ts`, run by app-lint)", () => {
    const app = join(import.meta.dirname, "../../..");
    const run = (...args: string[]) => spawnSync("bun", ["tools/method-inventory.ts", ...args], { cwd: app, encoding: "utf8" });

    it("exits 0 against this repo", () => {
      const r = run();
      expect(r.stderr).toBe("");
      expect(r.status).toBe(0);
    });

    it("exits non-zero and names the drift when Core lacks a declared method", () => {
      const fake = mkdtempSync(join(tmpdir(), "inventory-"));
      try {
        mkdirSync(join(fake, "daemon", "src"), { recursive: true });
        mkdirSync(join(fake, "app", "docs"), { recursive: true });
        writeFileSync(join(fake, "daemon", "src", "ControlServer.cpp"), 'if (m == QStringLiteral("ping")) {}\n');
        writeFileSync(join(fake, "app", "docs", "FEATURES.md"), "# Features\n");
        const r = run("--repo", fake);
        expect(r.status).not.toBe(0);
        expect(r.stderr).toContain("status.get");
      } finally {
        rmSync(fake, { recursive: true, force: true });
      }
    });
  });
});
