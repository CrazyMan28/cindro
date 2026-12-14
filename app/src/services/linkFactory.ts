/**
 * Which link the app runs on (PLAN F09, ARCHITECTURE 9). In Tauri it is the TauriLink to this
 * computer's Core (Rust holds the admin key and the socket), or, once this app is paired with
 * another computer's Core (S01), the TauriDeviceLink to it (Rust holds the device key, the pin
 * and the socket). A browser build has no link at all, except a
 * VITE_DEV_LINK=1 build (tests and local dev), which reads `#core=…&key=…` once and wipes it
 * from the address bar at once so the key never lands in history. Any fragment with a key is
 * wiped, read or refused, at start and on every later hashchange.
 */
import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  browserConnect,
  type ConnectNative,
  platformOf,
  tauriConnect,
} from "../native/connect";
import type { CoreLink } from "../protocol/link/CoreLink";
import { TauriLink, type TauriIpc } from "../protocol/link/TauriLink";
import { WsLink } from "../protocol/link/WsLink";
import { browserStore } from "../protocol/outbox";
import type { Platform } from "../screens/connect/machine";

export interface DevLink {
  url: string;
  key: string;
}

/** Exactly what the dev-link CSP allows (tools/csp.ts): ws://127.0.0.1:* and ws://localhost:*. */
const LOOPBACK = new Set(["127.0.0.1", "localhost"]);

/** A fragment that holds a key, read or not, must not stay in the address bar. */
const hasKey = (hash: string) =>
  new URLSearchParams(hash.replace(/^#/, "")).has("key");

/** `#core=<ws url>&key=<admin key>`, only for ws:// to this machine. */
export function readDevLink(hash: string): DevLink | undefined {
  const p = new URLSearchParams(hash.replace(/^#/, ""));
  const url = p.get("core");
  const key = p.get("key");
  if (!url || !key) return undefined;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return undefined;
  }
  if (u.protocol !== "ws:" || !LOOPBACK.has(u.hostname)) return undefined;
  return { url, key };
}

export interface LinkEnv {
  tauri: boolean;
  devLink: boolean;
  hash: string;
  clearHash(): void;
}

const tauriIpc: TauriIpc = {
  invoke: (cmd, args) => invoke(cmd, args),
  listen: (event, fn) => listen(event, fn),
  channel: (onMessage) => {
    const c = new Channel<ArrayBuffer>();
    c.onmessage = onMessage;
    return c;
  },
};

/** Where a dev-link WsLink keeps its outbox and resume cursor (F06 Outcome: S01 wires it). */
export const OUTBOX_KEY = "cindro.outbox";

export function createLink(env: LinkEnv): CoreLink | null {
  if (env.tauri) return new TauriLink(tauriIpc);
  if (!env.devLink) return null;
  const dev = readDevLink(env.hash);
  if (hasKey(env.hash)) env.clearHash();
  return dev ? new WsLink({ url: dev.url, token: dev.key, outbox: browserStore(OUTBOX_KEY, localStorage) }) : null;
}

/**
 * The link the app starts on (S01): in Tauri, the paired Core's device link when Rust has a saved
 * pairing (`device_saved`), else this computer's Core. A pairing that can't be read starts local.
 */
export async function startLink(env: LinkEnv, ipc: TauriIpc = tauriIpc, platform: Platform = "linux"): Promise<CoreLink | null> {
  if (!env.tauri) return createLink(env);
  const saved = await ipc.invoke("device_saved", {}).catch(() => null);
  const native = tauriConnect(ipc, platform, "");
  return (saved ? native.remoteLink() : native.localLink()) ?? new TauriLink(ipc);
}

/**
 * A dev-link build keeps wiping: a key put in the fragment after start (a pasted link) leaves
 * the address bar at once. It is not read: the app's link is chosen once, at start.
 */
export function wipeKeyFragments(env: {
  target: EventTarget;
  hash(): string;
  clear(): void;
}): () => void {
  const onChange = () => {
    if (hasKey(env.hash())) env.clear();
  };
  env.target.addEventListener("hashchange", onChange);
  return () => {
    env.target.removeEventListener("hashchange", onChange);
  };
}

/** The real environment, for main.tsx. */
const clearBrowserHash = () => {
  window.history.replaceState(
    window.history.state,
    "",
    window.location.pathname + window.location.search,
  );
};

export function browserLinkEnv(): LinkEnv {
  return {
    tauri: "__TAURI_INTERNALS__" in window,
    devLink: import.meta.env.VITE_DEV_LINK === "1",
    hash: window.location.hash,
    clearHash: clearBrowserHash,
  };
}

/** main.tsx: in a dev-link browser build, keep keys out of the address bar for the app's life. */
export function watchBrowserKeyFragments(env: LinkEnv): void {
  if (env.tauri || !env.devLink) return;
  wipeKeyFragments({
    target: window,
    hash: () => window.location.hash,
    clear: clearBrowserHash,
  });
}

/** Connect's platform calls (S01): Tauri's in the app, the browser's otherwise. */
export function createConnectNative(
  env: LinkEnv,
  userAgent: string,
): ConnectNative {
  const platform = platformOf(userAgent);
  return env.tauri
    ? tauriConnect(
        tauriIpc,
        platform,
        platform === "android" ? "Android phone" : "Cindro app",
      )
    : browserConnect(platform);
}

/** Search params a deep link or another window opens the app with (routes/search.ts, native/deepLinks.ts). */
const PLACE_PARAMS = ["unlock", "voice", "preview", "sheet", "ask", "card", "panel", "confirm"];

export interface StartEnv {
  tauri: boolean;
  pathname: string;
  search: string;
  /** The Tauri window's label (`main` for the app's window); undefined in a browser. */
  windowLabel: string | undefined;
}

/**
 * Whether this start plays the wake (S01, PLAN S01 build notes): once per app start, in the
 * app's main window, on a plain start. A window a deep link opened (a place in the path or in
 * the search), a pop-out or summon window, and `?nowake` skip it. A browser build (dev, e2e)
 * plays it only when asked with `?wake`, so specs land straight on their page.
 */
export function wakeOnStart(env: StartEnv): boolean {
  const q = new URLSearchParams(env.search);
  if (!env.tauri) return q.has("wake");
  if (q.has("nowake") || env.windowLabel !== "main") return false;
  if (env.pathname !== "/" && env.pathname !== "/home") return false;
  return !PLACE_PARAMS.some((p) => q.has(p));
}

/** The Tauri window this page runs in (Tauri puts it in the page's internals), if any. */
export function tauriWindowLabel(): string | undefined {
  const meta = (window as { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: unknown } } } }).__TAURI_INTERNALS__?.metadata;
  const label = meta?.currentWindow?.label;
  return typeof label === "string" ? label : undefined;
}
