/**
 * What Connect needs from the platform (S01, FEATURES N.remote-core-pairing,
 * N.tailnet-discovery, N.lend-settings). One interface; tests pass a fake. The Tauri build pairs
 * through Rust's `device_pair` (the key and the pin stay in Rust); finding servers on the tailnet,
 * reading the installer's lend INI and saving lend settings are N03/N04 commands, and until they
 * land those answer `unsupported`, which Connect turns into typing the address.
 */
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

export interface ConnectNative {
  platform: Platform;
  /** Whether a Core on this machine answers. */
  probeLocal(): Promise<boolean>;
  discover(): Promise<DiscoverResult>;
  /** Pairs with the 6-digit code; rejects with an error carrying `code` (offline, fp_mismatch, …). */
  pair(host: string, code: string): Promise<{ lend: Lend }>;
  setLend(lend: Lend): Promise<void>;
  openTailscale(): Promise<void>;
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

/**
 * A browser build (dev and tests): it can't see this machine's Core or the tailnet, so Connect
 * shows the tiles and asks for the address; pairing needs the desktop or Android app.
 */
export function browserConnect(platform: Platform = "linux"): ConnectNative {
  return {
    platform,
    probeLocal: () => Promise.resolve(false),
    discover: () => Promise.resolve({ error: "unsupported" }),
    pair: () => Promise.reject(unsupported()),
    setLend: () => Promise.resolve(),
    openTailscale: () => Promise.resolve(),
  };
}

/**
 * The Tauri build. A local Core answers when the link (Rust) reaches it; pairing is Rust's
 * `device_pair`, which keeps the key and the pin. Discovery and lend are N03/N04: until then
 * `unsupported` (type the address) and the defaults.
 */
export function tauriConnect(ipc: TauriIpc, platform: Platform, deviceName: string): ConnectNative {
  return {
    platform,
    probeLocal: async () => {
      if (platform === "android") return false;
      try {
        await ipc.invoke("link_call", { method: "ping", params: {} });
        return true;
      } catch {
        return false;
      }
    },
    discover: () => Promise.resolve({ error: "unsupported" }),
    pair: async (host, code) => {
      await ipc.invoke("device_pair", { host, code, fp: null, name: deviceName });
      return { lend: { ...DEFAULT_LEND } };
    },
    setLend: () => Promise.resolve(),
    // Only the tailscale_missing/signed_out errors offer it, and only N03's discovery reports them.
    openTailscale: () => Promise.resolve(),
  };
}
