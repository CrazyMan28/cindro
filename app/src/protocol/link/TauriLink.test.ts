import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { TauriLink, type TauriIpc } from "./TauriLink";

describe("TauriLink: the admin token never enters JS (ARCHITECTURE 9)", () => {
  it("connect takes no token argument", async () => {
    const invoke = vi.fn(() => Promise.resolve(undefined));
    const ipc: TauriIpc = { invoke, listen: () => Promise.resolve(() => undefined) };
    const link = new TauriLink(ipc);
    expect(link.connect.length).toBe(0);
    await link.connect();
    expect(invoke).toHaveBeenCalledWith("link_connect", expect.anything());
    for (const call of invoke.mock.calls as unknown[][]) {
      expect(JSON.stringify(call).toLowerCase()).not.toContain("token");
    }
  });

  it("its source never mentions a token", () => {
    const src = readFileSync(join(import.meta.dirname, "TauriLink.ts"), "utf8");
    expect(src.toLowerCase()).not.toMatch(/token/);
  });
});
