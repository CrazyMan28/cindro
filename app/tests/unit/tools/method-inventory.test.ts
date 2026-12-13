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

  it("flags app methods Core does not handle, unless FEATURES.md lists them as Core gaps", () => {
    const core = new Set(["ping", "status.get"]);
    expect(checkRegistry(["ping", "made.up"], core, new Set())).toEqual(["made.up"]);
    expect(checkRegistry(["ping", "made.up"], core, new Set(["made.up"]))).toEqual([]);
  });

  it("the app registry passes against the real daemon", () => {
    expect(checkRegistry(methodNames().filter((n) => !n.startsWith("test.")), coreMethods(repo), coreGaps(repo))).toEqual([]);
  });
});
