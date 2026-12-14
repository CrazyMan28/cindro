/**
 * Which link the app runs on (PLAN F09, ARCHITECTURE 9). In Tauri it is always the TauriLink:
 * Rust holds the admin key and the socket. A browser build has no link at all, except a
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

export const tauriIpc: TauriIpc = {
  invoke: (cmd, args) => invoke(cmd, args),
  listen: (event, fn) => listen(event, fn),
  channel: (onMessage) => {
    const c = new Channel<ArrayBuffer>();
    c.onmessage = onMessage;
    return c;
  },
};

export function createLink(env: LinkEnv): CoreLink | null {
  if (env.tauri) return new TauriLink(tauriIpc);
  if (!env.devLink) return null;
  const dev = readDevLink(env.hash);
  if (hasKey(env.hash)) env.clearHash();
  return dev ? new WsLink({ url: dev.url, token: dev.key }) : null;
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
