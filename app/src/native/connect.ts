/**
 * What Connect needs from the platform (S01, FEATURES N.remote-core-pairing,
 * N.tailnet-discovery, N.lend-settings). One interface; tests pass a fake. The Tauri build pairs
 * through Rust's `device_pair` (the key and the pin stay in Rust), then starts the device link
 * (`device_connect`) and reads and saves what bots may use here over it (`devices.lend.get/set`).
 * What isn't built yet answers `unsupported`, never a silent success: finding servers on the
 * tailnet and opening Tailscale are N03's, the installer INI's lend defaults and setting a Core
 * up on this PC are N04's. Connect turns each into words and a way on.
 */
import { wait } from "../design/motion";
import type { CoreLink } from "../protocol/link/CoreLink";
import { browserStore } from "../protocol/outbox";
import { DEVICE_STATE, TauriDeviceLink } from "../protocol/link/TauriDeviceLink";
import { TauriLink } from "../protocol/link/TauriLink";
import type { Platform } from "../screens/connect/machine";
import type { TauriIpc } from "./ipc";

export type { Platform };

export interface Server {
  host: string;
  name: string;
  reachable: boolean;
}

export type DiscoverResult = { servers: Server[] } | { error: "missing" | "signed_out" | "unsupported" | "error" };

/** What bots may use on this computer (`devices.lend.get/set`, the installer INI's `[lend]`). */
export interface Lend {
  files: boolean;
  desktop: boolean;
  claude: boolean;
  real: "ask" | "never";
}

export const DEFAULT_LEND: Lend = { files: false, desktop: false, claude: false, real: "ask" };

/** A finished pairing: this device's id, whether it is the Core paired before, and Core's lend. */
export interface Paired {
  deviceId: string;
  sameCore: boolean;
  lend: Lend;
}

/** The paired server as the webview may know it: its address and this device's id. */
export interface SavedServer {
  host: string;
  deviceId: string;
}

/** Where the device link keeps its outbox and resume cursor (cleared on a new Core). */
export const DEVICE_OUTBOX_KEY = "cindro.outbox.device";

export interface ConnectNative {
  platform: Platform;
  /** Whether this build can run on a Core on this computer at all (not the browser, not Android). */
  canUseLocal: boolean;
  /** Whether a Core on this machine answers (within `localProbe`). */
  probeLocal(): Promise<boolean>;
  discover(): Promise<DiscoverResult>;
  /** The installer INI's `[lend]`; `unsupported` until N04. */
  lendDefaults(): Promise<Lend>;
  /** Pairs with the 6-digit code; rejects with an error carrying `code` (offline, bad_pair_code, …). */
  pair(host: string, code: string): Promise<Paired>;
  /** Saves the lend with `devices.lend.set` over the device link. */
  setLend(deviceId: string, lend: Lend): Promise<void>;
  /** `unsupported` until N03. */
  openTailscale(): Promise<void>;
  /** Sets Cindro Core up on this PC (Windows); `unsupported` until N04. */
  installMode(): Promise<void>;
  saved(): Promise<SavedServer | null>;
  /** Forgets the paired server ("Use this PC"). */
  forget(): Promise<void>;
  /** The app's link to the paired Core, or null where there is none (the browser). */
  remoteLink(): CoreLink | null;
  /** The app's link to this computer's Core, or null where there is none. */
  localLink(): CoreLink | null;
}

/** The error code a native call rejected with, or "error". */
export function errorCode(e: unknown): string {
  if (typeof e === "object" && e !== null && "code" in e) {
    const { code } = e;
    if (typeof code === "string" && code.length > 0) return code;
  }
  return "error";
}

/** The platform from the webview's user agent: Android, Windows, else Linux. */
export function platformOf(userAgent: string): Platform {
  if (/android/i.test(userAgent)) return "android";
  if (/windows/i.test(userAgent)) return "windows";
  return "linux";
}

const unsupported = () => Object.assign(new Error("unsupported"), { code: "unsupported" });
const refuse = <T>(): Promise<T> => Promise.reject(unsupported());

/**
 * A browser build (dev and tests): it can't see this machine's Core or the tailnet and it can't
 * pair, so Connect shows the tiles, asks for the address, and says pairing needs the app.
 */
export function browserConnect(platform: Platform = "linux"): ConnectNative {
  return {
    platform,
    canUseLocal: false,
    probeLocal: () => Promise.resolve(false),
    discover: () => Promise.resolve({ error: "unsupported" }),
    lendDefaults: refuse,
    pair: refuse,
    setLend: refuse,
    openTailscale: refuse,
    installMode: refuse,
    saved: () => Promise.resolve(null),
    forget: () => Promise.resolve(),
    remoteLink: () => null,
    localLink: () => null,
  };
}

/** Resolves with `p`, or `fallback` once `ms` passes first. */
function within<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const t = setTimeout(() => { resolve(fallback); }, ms);
    p.then(
      (v) => { clearTimeout(t); resolve(v); },
      () => { clearTimeout(t); resolve(fallback); },
    );
  });
}

/** Resolves true once Rust says the device link is up (or warned), false on blocked or after `ms`. */
async function whenDeviceUp(ipc: TauriIpc, ms: number): Promise<{ up: Promise<boolean>; stop: () => void }> {
  let settle: (v: boolean) => void = () => undefined;
  const up = new Promise<boolean>((r) => { settle = r; });
  const timer = setTimeout(() => { settle(false); }, ms);
  const off = await ipc.listen(DEVICE_STATE, (e) => {
    const state = (e.payload as { state?: unknown } | null)?.state;
    if (state === "connected" || state === "fp_warning") settle(true);
    if (state === "blocked") settle(false);
  });
  return {
    up,
    stop: () => {
      clearTimeout(timer);
      off();
    },
  };
}

function asLend(v: unknown, base: Lend): Lend {
  const l = (v as { lend?: Record<string, unknown> } | null)?.lend;
  if (!l || typeof l !== "object") return base;
  const bool = (x: unknown, d: boolean) => (typeof x === "boolean" ? x : d);
  return {
    files: bool(l.files, base.files),
    desktop: bool(l.desktop, base.desktop),
    claude: bool(l.claude, base.claude),
    real: l.real === "never" ? "never" : l.real === "ask" ? "ask" : base.real,
  };
}

/**
 * The Tauri build. A local Core answers when Rust's admin link connects to it; pairing is Rust's
 * `device_pair`, which keeps the key and the pin, then `device_connect` starts the device link.
 */
export function tauriConnect(ipc: TauriIpc, platform: Platform, deviceName: string): ConnectNative {
  const lendDefaults = refuse<Lend>;
  return {
    platform,
    canUseLocal: platform !== "android",
    probeLocal: () => {
      if (platform === "android") return Promise.resolve(false);
      return within(
        ipc.invoke("link_connect", {}).then(() => true),
        wait("localProbe"),
        false,
      );
    },
    discover: () => Promise.resolve({ error: "unsupported" }),
    lendDefaults,
    pair: async (host, code) => {
      const reply = (await ipc.invoke("device_pair", { host, code, fp: null, name: deviceName })) as { deviceId?: unknown; sameCore?: unknown } | null;
      const deviceId = typeof reply?.deviceId === "string" ? reply.deviceId : "";
      const sameCore = reply?.sameCore === true;
      const base = await lendDefaults().catch(() => DEFAULT_LEND);
      const watch = await whenDeviceUp(ipc, wait("localProbe"));
      try {
        await ipc.invoke("device_connect", {});
        if (!(await watch.up)) return { deviceId, sameCore, lend: base };
        const got = await ipc.invoke("device_call", { method: "devices.lend.get", params: { device_id: deviceId } });
        return { deviceId, sameCore, lend: asLend(got, base) };
      } catch {
        // Paired all the same: the lend step starts from the defaults.
        return { deviceId, sameCore, lend: base };
      } finally {
        watch.stop();
      }
    },
    setLend: async (deviceId, lend) => {
      const patch = { files: lend.files, desktop: lend.desktop, claude: lend.claude, real: lend.real };
      await ipc.invoke("device_call", { method: "devices.lend.set", params: { device_id: deviceId, patch } });
    },
    openTailscale: refuse,
    installMode: refuse,
    saved: async () => {
      const s = (await ipc.invoke("device_saved", {})) as { host?: unknown; deviceId?: unknown } | null;
      if (!s || typeof s.host !== "string" || s.host === "") return null;
      return { host: s.host, deviceId: typeof s.deviceId === "string" ? s.deviceId : "" };
    },
    forget: async () => {
      await ipc.invoke("device_forget", {});
    },
    remoteLink: () =>
      new TauriDeviceLink(ipc, platform === "android" ? "phone" : "client", typeof localStorage === "undefined" ? {} : { outbox: browserStore(DEVICE_OUTBOX_KEY, localStorage) }),
    localLink: () => new TauriLink(ipc),
  };
}
