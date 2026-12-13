import { describe, expect, it } from "vitest";
import { PREVIEW_PORT, e2ePort } from "../../../tools/e2e-port.ts";

describe("e2ePort", () => {
  it("uses E2E_PORT when it is set", () => {
    expect(e2ePort({ E2E_PORT: "5123" }, "/any")).toBe(5123);
  });

  it("rejects an E2E_PORT that is not a usable TCP port", () => {
    for (const bad of ["abc", "80", "70000", "41.5"]) {
      expect(() => e2ePort({ E2E_PORT: bad }, "/any")).toThrow(/E2E_PORT/);
    }
  });

  it("never defaults to the `bun run preview` port, so a running preview is never reused", () => {
    for (const cwd of ["/a", "/home/u/cindro/app", "/home/u/cindro/.claude/worktrees/x/app"]) {
      expect(e2ePort({}, cwd)).not.toBe(PREVIEW_PORT);
    }
  });

  it("is stable for one worktree and spreads parallel worktrees over different ports", () => {
    const a = "/home/u/cindro/.claude/worktrees/F02/app";
    const b = "/home/u/cindro/.claude/worktrees/F03/app";
    expect(e2ePort({}, a)).toBe(e2ePort({}, a));
    expect(e2ePort({}, a)).not.toBe(e2ePort({}, b));
    const port = e2ePort({}, a);
    expect(port).toBeGreaterThanOrEqual(4200);
    expect(port).toBeLessThan(5200);
  });
});
