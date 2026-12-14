/**
 * S01 review fixes: what Connect asks of the platform. The Tauri build pairs through Rust
 * (`device_pair`), then starts the device link (`device_connect`) and reads and saves what bots
 * may use on this computer over it (`devices.lend.get/set`); what isn't built yet (tailnet
 * discovery and Tailscale, N03; the installer INI and install mode, N04) answers `unsupported`,
 * never a silent success. The browser build can't pair at all and says so.
 */
import { describe, expect, it, vi } from "vitest";
import { wait } from "../design/motion";
import { browserConnect, DEFAULT_LEND, errorCode, tauriConnect } from "./connect";
import type { TauriIpc } from "./ipc";

type Handler = (args: Record<string, unknown>) => unknown;

/** A fake Tauri IPC: commands answered by `handlers`, and `emit` for Rust's events. */
function fakeIpc(handlers: Record<string, Handler>) {
  const listeners = new Map<string, Set<(e: { payload: unknown }) => void>>();
  const calls: [string, Record<string, unknown>][] = [];
  const ipc: TauriIpc = {
    invoke: (cmd, args = {}) => {
      calls.push([cmd, args]);
      const h = handlers[cmd];
      if (!h) return Promise.reject(Object.assign(new Error(`no ${cmd}`), { code: "unsupported" }));
      try {
        return Promise.resolve(h(args));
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
  return { ipc, calls, emit, names: () => calls.map(([c]) => c) };
}

const refuse = (code: string) => () => {
  throw Object.assign(new Error(code), { code });
};

describe("tauriConnect: pairing", () => {
  it("pairs, starts the device link, and pre-fills the lend step from what Core has for this device", async () => {
    const f = fakeIpc({
      device_pair: () => ({ deviceId: "dev-1", sameCore: false, fpWarning: false, capabilities: {} }),
      device_connect: () => {
        queueMicrotask(() => { f.emit("device://state", { state: "connected", latencyMs: 9 }); });
        return null;
      },
      device_call: ({ method }) =>
        method === "devices.lend.get" ? { lend: { files: true, desktop: true, claude: false, real: "never", exec: false, revision: 3 } } : {},
    });
    const native = tauriConnect(f.ipc, "linux", "Laptop");
    const r = await native.pair("cindro-core:8796", "123456");
    expect(r).toEqual({ deviceId: "dev-1", sameCore: false, lend: { files: true, desktop: true, claude: false, real: "never" } });
    expect(f.names()).toEqual(["device_pair", "device_connect", "device_call"]);
    // No pin crosses: the fp argument is empty and nothing comes back but the device id.
    expect(f.calls[0]?.[1]).toEqual({ host: "cindro-core:8796", code: "123456", fp: null, name: "Laptop" });
    expect(f.calls[2]?.[1]).toEqual({ method: "devices.lend.get", params: { device_id: "dev-1" } });
  });

  it("falls back to the defaults when Core's lend can't be read in time", async () => {
    vi.useFakeTimers();
    try {
      const f = fakeIpc({
        device_pair: () => ({ deviceId: "dev-2", sameCore: true }),
        device_connect: () => null,
      });
      const p = tauriConnect(f.ipc, "windows", "PC").pair("core:8796", "654321");
      await vi.advanceTimersByTimeAsync(wait("localProbe") + 10);
      await expect(p).resolves.toEqual({ deviceId: "dev-2", sameCore: true, lend: DEFAULT_LEND });
    } finally {
      vi.useRealTimers();
    }
  });

  it("passes Core's refusal through as its code", async () => {
    const f = fakeIpc({ device_pair: refuse("bad_pair_code") });
    const e = await tauriConnect(f.ipc, "linux", "Laptop").pair("core:8796", "000000").catch((x: unknown) => x);
    expect(errorCode(e)).toBe("bad_pair_code");
    expect(f.names()).toEqual(["device_pair"]);
  });

  it("saves the lend over the device link with devices.lend.set", async () => {
    const f = fakeIpc({ device_call: () => ({ lend: {} }) });
    await tauriConnect(f.ipc, "linux", "Laptop").setLend("dev-1", { files: true, desktop: false, claude: true, real: "ask" });
    expect(f.calls).toEqual([
      ["device_call", { method: "devices.lend.set", params: { device_id: "dev-1", patch: { files: true, desktop: false, claude: true, real: "ask" } } }],
    ]);
  });

  it("a lend that can't be saved fails, never a silent success", async () => {
    const f = fakeIpc({ device_call: refuse("offline") });
    const e = await tauriConnect(f.ipc, "linux", "Laptop").setLend("dev-1", DEFAULT_LEND).catch((x: unknown) => x);
    expect(errorCode(e)).toBe("offline");
  });
});

describe("tauriConnect: this computer's Core", () => {
  it("asks the app's link to connect, and waits for the answer", async () => {
    const ok = fakeIpc({ link_connect: () => ({ state: "connected" }) });
    await expect(tauriConnect(ok.ipc, "linux", "L").probeLocal()).resolves.toBe(true);
    expect(ok.names()).toEqual(["link_connect"]);
    const down = fakeIpc({ link_connect: refuse("offline") });
    await expect(tauriConnect(down.ipc, "linux", "L").probeLocal()).resolves.toBe(false);
  });

  it("gives up after localProbe when the link never answers", async () => {
    vi.useFakeTimers();
    try {
      const f = fakeIpc({ link_connect: () => new Promise(() => undefined) });
      const p = tauriConnect(f.ipc, "windows", "PC").probeLocal();
      await vi.advanceTimersByTimeAsync(wait("localProbe") + 10);
      await expect(p).resolves.toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("Android never has one, and never asks", async () => {
    const f = fakeIpc({});
    const native = tauriConnect(f.ipc, "android", "Phone");
    await expect(native.probeLocal()).resolves.toBe(false);
    expect(native.canUseLocal).toBe(false);
    expect(f.names()).toEqual([]);
  });
});

describe("tauriConnect: the saved pairing", () => {
  it("reads the saved server (address and name only) and forgets it", async () => {
    const f = fakeIpc({ device_saved: () => ({ host: "core:8796", name: "Laptop", deviceId: "dev-1" }), device_forget: () => null });
    const native = tauriConnect(f.ipc, "linux", "Laptop");
    await expect(native.saved()).resolves.toEqual({ host: "core:8796", deviceId: "dev-1" });
    await native.forget();
    expect(f.names()).toEqual(["device_saved", "device_forget"]);
  });

  it("nothing saved reads as null", async () => {
    const f = fakeIpc({ device_saved: () => null });
    await expect(tauriConnect(f.ipc, "linux", "L").saved()).resolves.toBeNull();
  });

  it("makes the app's links: the device link for the paired Core, the admin link for this one", () => {
    const f = fakeIpc({});
    const native = tauriConnect(f.ipc, "linux", "Laptop");
    expect(native.remoteLink()?.role).toBe("client");
    expect(native.localLink()?.role).toBe("admin");
    expect(tauriConnect(f.ipc, "android", "Phone").remoteLink()?.role).toBe("phone");
  });
});

describe("what isn't built yet answers unsupported (N03, N04)", () => {
  it.each(["openTailscale", "installMode", "lendDefaults"] as const)("tauri %s", async (name) => {
    const native = tauriConnect(fakeIpc({}).ipc, "windows", "PC");
    expect(errorCode(await native[name]().catch((e: unknown) => e))).toBe("unsupported");
  });

  it("tauri discovery", async () => {
    await expect(tauriConnect(fakeIpc({}).ipc, "linux", "L").discover()).resolves.toEqual({ error: "unsupported" });
  });
});

describe("browserConnect", () => {
  it("can't pair, save a lend, open Tailscale or set up a Core, and says so", async () => {
    const b = browserConnect();
    for (const p of [b.pair("core:8796", "123456"), b.setLend("dev-1", DEFAULT_LEND), b.openTailscale(), b.installMode(), b.lendDefaults()]) {
      expect(errorCode(await p.catch((e: unknown) => e))).toBe("unsupported");
    }
  });

  it("has no local Core, no saved pairing and no links of its own", async () => {
    const b = browserConnect();
    expect(b.canUseLocal).toBe(false);
    await expect(b.probeLocal()).resolves.toBe(false);
    await expect(b.saved()).resolves.toBeNull();
    await expect(b.forget()).resolves.toBeUndefined();
    expect(b.remoteLink()).toBeNull();
    expect(b.localLink()).toBeNull();
  });
});
