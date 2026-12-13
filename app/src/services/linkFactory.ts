/**
 * Which link the app runs on (PLAN F09, ARCHITECTURE 9). In Tauri it is always the TauriLink:
 * Rust holds the admin key and the socket. A browser build has no link at all, except a
 * VITE_DEV_LINK=1 build (tests and local dev), which reads `#core=…&key=…` once and wipes it
 * from the address bar at once so the key never lands in history.
 */
import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { CoreLink } from "../protocol/link/CoreLink";
import { TauriLink, type TauriIpc } from "../protocol/link/TauriLink";
import { WsLink } from "../protocol/link/WsLink";

export interface DevLink {
  url: string;
  key: string;
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** `#core=<ws url>&key=<admin key>`, only for ws/wss to this machine. */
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
  if ((u.protocol !== "ws:" && u.protocol !== "wss:") || !LOOPBACK.has(u.hostname)) return undefined;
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

export function createLink(env: LinkEnv): CoreLink | null {
  if (env.tauri) return new TauriLink(tauriIpc);
  if (!env.devLink) return null;
  const dev = readDevLink(env.hash);
  if (dev) env.clearHash();
  return dev ? new WsLink({ url: dev.url, token: dev.key }) : null;
}

/** The real environment, for main.tsx. */
export function browserLinkEnv(): LinkEnv {
  return {
    tauri: "__TAURI_INTERNALS__" in window,
    devLink: import.meta.env.VITE_DEV_LINK === "1",
    hash: window.location.hash,
    clearHash: () => {
      window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    },
  };
}
