/**
 * S01 review fix: the app's link to a paired Core (Contract C) through the Tauri shell. Rust holds
 * the device key, the pin and the socket (`device_connect`, `device_call`, `device_close`); this
 * side sends method names and params and hears `device://state` and `device://event` back. The
 * outbox and resume run here (LocalResume), in the store the app gives it.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CoreError } from "../contractA/errors";
import type { TauriIpc } from "../../native/ipc";
import { memoryStore } from "../outbox";
import { DEVICE_EVENT, DEVICE_STATE, TauriDeviceLink } from "./TauriDeviceLink";

function fakeIpc(answer: (cmd: string, args: Record<string, unknown>) => unknown = () => null) {
  const listeners = new Map<string, Set<(e: { payload: unknown }) => void>>();
  const calls: [string, Record<string, unknown>][] = [];
  const ipc: TauriIpc = {
    invoke: (cmd, args = {}) => {
      calls.push([cmd, args]);
      try {
        return Promise.resolve(answer(cmd, args));
      } catch (e) {
        return Promise.reject(e instanceof Error ? e : new Error(String(e)));
      }
    },
    listen: (event, fn) => {
      const set = listeners.get(event) ?? new Set();
      set.add(fn);
      listeners.set(event, set);
      return Promise.resolve(() => { set.delete(fn); });
    },
  };
  const emit = (event: string, payload: unknown) => {
    for (const fn of [...(listeners.get(event) ?? [])]) fn({ payload });
  };
  return { ipc, calls, emit };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("TauriDeviceLink", () => {
  it("connects through device_connect and is connected when Rust says so", async () => {
    const f = fakeIpc();
    const link = new TauriDeviceLink(f.ipc, "client", { outbox: memoryStore() });
    expect(link.role).toBe("client");
    const p = link.connect();
    await tick();
    expect(link.state).toBe("connecting");
    expect(f.calls.map(([c]) => c)).toEqual(["device_connect"]);
    f.emit(DEVICE_STATE, { state: "connected", latencyMs: 12 });
    await p;
    expect(link.state).toBe("connected");
    link.close();
  });

  it("a phone that connected with a warned fp is connected too", async () => {
    const f = fakeIpc();
    const link = new TauriDeviceLink(f.ipc, "phone", { outbox: memoryStore() });
    const p = link.connect();
    await tick();
    f.emit(DEVICE_STATE, { state: "fp_warning" });
    await p;
    expect(link.state).toBe("connected");
    link.close();
  });

  it("an offline state keeps Rust's retry countdown", async () => {
    const f = fakeIpc();
    const link = new TauriDeviceLink(f.ipc, "client", { outbox: memoryStore() });
    const p = link.connect().catch((e: unknown) => e);
    await tick();
    const before = Date.now();
    f.emit(DEVICE_STATE, { state: "offline", retryInMs: 2000, attempt: 2 });
    expect(await p).toBeInstanceOf(CoreError);
    expect(link.state).toBe("offline");
    expect(link.attempt).toBe(2);
    expect(link.nextRetryAt).toBeGreaterThanOrEqual(before + 2000);
    link.close();
  });

  it("blocked says why: an fp mismatch is the changed identity", async () => {
    const f = fakeIpc();
    const link = new TauriDeviceLink(f.ipc, "client", { outbox: memoryStore() });
    const p = link.connect().catch((e: unknown) => e);
    await tick();
    f.emit(DEVICE_STATE, { state: "blocked", reason: "fp_mismatch" });
    const e = await p;
    expect(e).toBeInstanceOf(CoreError);
    expect((e as CoreError).code).toBe("fp_mismatch");
    expect(link.state).toBe("blocked");
    expect(link.blockedReason).toBe("fp_mismatch");
    link.close();
  });

  it("calls go through device_call, and Core's events come back", async () => {
    const f = fakeIpc((cmd, args) => (cmd === "device_call" ? { echoed: args.method } : null));
    const link = new TauriDeviceLink(f.ipc, "client", { outbox: memoryStore() });
    const p = link.connect();
    await tick();
    f.emit(DEVICE_STATE, { state: "connected" });
    await p;
    await expect(link.callRaw("devices.overview", {})).resolves.toEqual({ echoed: "devices.overview" });
    expect(f.calls.at(-1)).toEqual(["device_call", { method: "devices.overview", params: {} }]);
    const got: unknown[] = [];
    link.onEvent((e) => got.push(e));
    f.emit(DEVICE_EVENT, { event: "devices.changed", data: {} });
    expect(got).toEqual([{ event: "devices.changed", data: {} }]);
    link.close();
  });

  it("close stops the device link and leaves it idle", async () => {
    const f = fakeIpc();
    const link = new TauriDeviceLink(f.ipc, "client", { outbox: memoryStore() });
    const p = link.connect();
    await tick();
    f.emit(DEVICE_STATE, { state: "connected" });
    await p;
    link.close();
    expect(link.state).toBe("idle");
    expect(f.calls.at(-1)?.[0]).toBe("device_close");
    // A late state from Rust doesn't revive a closed link.
    f.emit(DEVICE_STATE, { state: "connected" });
    expect(link.state).toBe("idle");
  });

  it("holds no key and never names one", () => {
    const src = readFileSync(join(import.meta.dirname, "TauriDeviceLink.ts"), "utf8").toLowerCase();
    expect(src).not.toMatch(/token|secret|seed/);
  });
});
