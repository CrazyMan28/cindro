import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { fakeTauri } from "../../../tests/contract/fakeTauri";
import { CoreError } from "../contractA/errors";
import { FakeCore } from "./FakeLink";
import { LINK_EVENT, LINK_STATE, TauriLink, type TauriIpc } from "./TauriLink";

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

describe("TauriLink races (ARCHITECTURE 9)", () => {
  const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
  const setup = () => {
    const core = new FakeCore();
    const ipc = fakeTauri(core);
    return { core, ipc, link: new TauriLink(ipc) };
  };

  it("concurrent connects listen once and invoke link_connect once", async () => {
    const { core, ipc, link } = setup();
    await Promise.all([link.connect(), link.connect(), link.connect()]);
    expect(ipc.listenerCount(LINK_EVENT)).toBe(1);
    expect(ipc.listenerCount(LINK_STATE)).toBe(1);
    expect(ipc.invoked().filter((c) => c === "link_connect")).toHaveLength(1);
    const got: unknown[] = [];
    link.onEvent((e) => got.push(e));
    core.emit("x", 1);
    expect(got).toEqual([{ event: "x", data: 1 }]);
    link.close();
  });

  it("close() during an in-flight connect wins: the link stays idle", async () => {
    const { ipc, link } = setup();
    const release = ipc.holdConnect();
    const p = link.connect().catch((e: unknown) => e);
    await tick();
    link.close();
    release();
    const err = await p;
    expect(err).toBeInstanceOf(CoreError);
    expect(link.state).toBe("idle");
    await tick(10);
    expect(link.state).toBe("idle");
  });

  it("a state event that arrives while link_connect is in flight is not overwritten", async () => {
    const base = fakeTauri(new FakeCore());
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => { release = r; });
    const ipc: TauriIpc = {
      listen: (e, fn) => base.listen(e, fn),
      // Rust answered "connected", but its newer no_token event reached JS first.
      invoke: (cmd, args) => (cmd === "link_connect" ? gate.then(() => ({ state: "connected" })) : base.invoke(cmd, args)),
    };
    const link = new TauriLink(ipc);
    const p = link.connect().catch(() => undefined);
    await tick();
    base.emitState({ state: "no_token" });
    release();
    await p;
    expect(link.state).toBe("no_token");
  });

  it("uses the state link_connect returns", async () => {
    const core = new FakeCore();
    const base = fakeTauri(core);
    const ipc: TauriIpc = {
      listen: (e, fn) => base.listen(e, fn),
      invoke: (cmd, args) => (cmd === "link_connect" ? Promise.resolve({ state: "connected" }) : base.invoke(cmd, args)),
    };
    const link = new TauriLink(ipc);
    await link.connect();
    expect(link.state).toBe("connected");
  });

  it("exposes the retry the Rust loop scheduled", async () => {
    const { ipc, link } = setup();
    await link.connect();
    const before = Date.now();
    ipc.emitState({ state: "offline", retryInMs: 4000, attempt: 3 });
    expect(link.state).toBe("offline");
    expect(link.attempt).toBe(3);
    expect(link.nextRetryAt).toBeGreaterThanOrEqual(before + 4000);
    expect(link.nextRetryAt).toBeLessThan(before + 4500);
    ipc.emitState({ state: "connected" });
    expect(link.attempt).toBe(0);
    expect(link.nextRetryAt).toBeUndefined();
    link.close();
  });

  it("retryNow asks Rust to reconnect now", async () => {
    const { core, ipc, link } = setup();
    await link.connect();
    core.drop();
    expect(link.state).toBe("offline");
    await link.retryNow();
    expect(ipc.invoked().filter((c) => c === "link_connect")).toHaveLength(2);
    expect(link.state).toBe("connected");
    link.close();
  });

  it("a missing admin key rejects connect with a CoreError carrying no_admin_key", async () => {
    const ipc: TauriIpc = {
      listen: () => Promise.resolve(() => undefined),
      invoke: (cmd) =>
        cmd === "link_connect"
          ? Promise.reject(Object.assign(new Error("no control key"), { code: "no_admin_key", state: "no_token" }))
          : Promise.resolve(null),
    };
    const link = new TauriLink(ipc);
    const err = await link.connect().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CoreError);
    expect((err as CoreError).code).toBe("no_admin_key");
    expect((err as CoreError).copy.fix?.action).toBe("repair_admin_key");
    expect(link.state).toBe("no_token");
  });
});
