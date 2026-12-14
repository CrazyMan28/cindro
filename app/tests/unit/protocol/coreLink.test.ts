import { describe, expect, it } from "vitest";
import type { Diagnostic } from "../../../src/protocol/link/CoreLink";
import { FakeCore, FakeLink } from "../../../src/protocol/link/FakeLink";

describe("CoreLink events() (ARCHITECTURE 3)", () => {
  it("an overflowing queue drops the oldest event and says so with its own diagnostic kind", async () => {
    const core = new FakeCore();
    const link = new FakeLink(core);
    await link.connect();
    const diags: Diagnostic[] = [];
    link.onDiagnostic((d) => diags.push(d));
    const it = link.events()[Symbol.asyncIterator]();
    for (let i = 0; i <= 1000; i++) core.emit(`e${String(i)}`, i);
    expect(diags).toEqual([{ kind: "dropped", event: "e0" }]);
    await expect(it.next()).resolves.toEqual({ done: false, value: { event: "e1", data: 1 } });
    await it.return?.();
    link.close();
  });
});
