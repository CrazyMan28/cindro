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
    expect((err as CoreError).copy.fix.action).toBe("repair_admin_key");
    expect(link.state).toBe("no_token");
  });
});

describe("TauriLink: watching and the outbox (F06)", () => {
  const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
  /** Records every invoke with its args; `hold(cmd)` keeps that command's replies from JS until release(). */
  const recorder = () => {
    const base = fakeTauri(new FakeCore());
    const calls: { cmd: string; args: Record<string, unknown> | undefined }[] = [];
    const held = new Map<string, (() => void)[]>();
    let holding = new Set<string>();
    const ipc: TauriIpc = {
      listen: (e, fn) => base.listen(e, fn),
      invoke: (cmd, args) => {
        calls.push({ cmd, args });
        const reply = base.invoke(cmd, args);
        if (!holding.has(cmd)) return reply;
        // Rust answered at once; the reply reaches JS only on release().
        return new Promise((resolve, reject) => {
          const list = held.get(cmd) ?? [];
          list.push(() => { reply.then(resolve, reject); });
          held.set(cmd, list);
        });
      },
    };
    return {
      base,
      ipc,
      calls,
      watches: () => calls.filter((c) => c.cmd === "link_watch").map((c) => c.args?.ids),
      hold: (cmd: string) => { holding = new Set([...holding, cmd]); },
      release: (cmd: string) => {
        holding = new Set([...holding].filter((c) => c !== cmd));
        for (const go of held.get(cmd)?.splice(0) ?? []) go();
      },
    };
  };

  it("never sends link_watch after close, even when a watcher lets go then", async () => {
    const r = recorder();
    const link = new TauriLink(r.ipc);
    const off = link.watchSessions(["s1"]);
    await link.connect();
    expect(r.watches()).toEqual([["s1"]]);
    link.close();
    off();
    await tick(20);
    expect(r.watches()).toEqual([["s1"]]);
  });

  it("sends the window's union again on the next connect after close (Rust dropped its share)", async () => {
    const r = recorder();
    const link = new TauriLink(r.ipc);
    link.watchSessions(["s1"]);
    await link.connect();
    link.close();
    await link.connect();
    const cmds = r.calls.map((c) => c.cmd).filter((c) => c !== "link_outbox");
    expect(cmds).toEqual(["link_watch", "link_connect", "link_close", "link_watch", "link_connect"]);
    expect(r.watches()).toEqual([["s1"], ["s1"]]);
    link.close();
  });

  it("sends one link_watch at a time, so Rust never applies an older union last", async () => {
    const r = recorder();
    const link = new TauriLink(r.ipc);
    await link.connect();
    r.hold("link_watch");
    link.watchSessions(["a"]);
    await tick(10);
    expect(r.watches()).toEqual([["a"]]);
    link.watchSessions(["b"]);
    await tick(10);
    expect(r.watches()).toEqual([["a"]]);
    r.release("link_watch");
    await tick(10);
    expect(r.watches()).toEqual([["a"], ["a", "b"]]);
    link.close();
  });

  it("sends what watchers hold even when the union is unchanged, the lowest seq when two say so in one tick", async () => {
    const r = recorder();
    const link = new TauriLink(r.ipc);
    const off = link.watchSessions(["s"]);
    await link.connect();
    off();
    link.watchSessions(["s"], { s: 5 });
    link.watchSessions(["s"], { s: 3 });
    await tick(10);
    const sent = r.calls.filter((c) => c.cmd === "link_watch").map((c) => c.args);
    expect(sent.at(-1)).toEqual({ ids: ["s"], seen: { s: 3 } });
    link.close();
  });

  it("a late link_outbox snapshot never overwrites newer link://outbox items", async () => {
    const r = recorder();
    r.hold("link_outbox");
    const link = new TauriLink(r.ipc);
    await tick();
    // Rust's outbox changes after the snapshot was asked for: the event is newer.
    await link.send({ session_id: "s1", text: "newer" });
    await tick();
    expect(link.outbox().map((i) => i.text)).toEqual(["newer"]);
    r.release("link_outbox");
    await tick(10);
    expect(link.outbox().map((i) => i.text)).toEqual(["newer"]);
  });
});
