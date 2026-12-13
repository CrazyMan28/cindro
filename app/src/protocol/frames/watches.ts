/**
 * Shared desktop watches (F12, FEATURES N.agent-desktop-mirror, ARCHITECTURE 4.5). Everyone who
 * wants one desktop at one mode shares one Core watch: the widest requested width wins, a watch
 * with no frame for 6 s is made again, and every watch is made again after a reconnect (Core's
 * watches belong to the socket). The last holder leaving lets it go.
 */
import "../contractA/methods/desktop";
import { asCoreError, type CoreLink } from "../link/CoreLink";
import type { CoreError } from "../contractA/errors";
import type { DesktopFrame } from "./binaryFrame";

export const STALE_MS = 6000;

export interface WatchTarget {
  sessionId?: string | undefined;
  botId?: string | undefined;
  deskId?: string | undefined;
}

export interface WatchOpts {
  width: number;
  mode: "thumb" | "live";
}

export interface WatchHolder {
  onFrame(f: DesktopFrame): void;
  /** Why there is no watch (e.g. `no_agent_desktop`); it is tried again after 6 s. */
  onError?(e: CoreError): void;
}

export interface DesktopWatches {
  /** Holds a watch; the returned function lets go (calling it twice is fine). */
  watch(target: WatchTarget, opts: WatchOpts, holder: WatchHolder): () => void;
  /** How many distinct watches are held. */
  active(): number;
  /** The Core watch ids in use now. */
  watchIds(): string[];
  dispose(): void;
}

interface Entry {
  key: string;
  params: Record<string, unknown>;
  holders: Map<symbol, { width: number; holder: WatchHolder }>;
  watchId: string | undefined;
  width: number;
  making: boolean;
  /** Something changed while a watch was being made: look again when it answers. */
  again: boolean;
  /** Make a new watch even at the same width (no frames, or an error). */
  remake: boolean;
  lastAt: number;
  timer: ReturnType<typeof setTimeout> | undefined;
}

function targetParams(t: WatchTarget): Record<string, unknown> {
  if (t.deskId !== undefined) return { desk_id: t.deskId };
  if (t.botId !== undefined) return { bot_id: t.botId };
  return { session_id: t.sessionId };
}

export function createDesktopWatches(link: CoreLink, opts: { staleMs?: number } = {}): DesktopWatches {
  const staleMs = opts.staleMs ?? STALE_MS;
  const entries = new Map<string, Entry>();
  const byId = new Map<string, Entry>();
  let disposed = false;

  const unwatch = (id: string) => {
    byId.delete(id);
    if (link.state === "connected") link.call("desktop.unwatch", { watch_id: id }).catch(() => undefined);
  };

  const widest = (e: Entry) => Math.max(...[...e.holders.values()].map((h) => h.width));

  const schedule = (e: Entry, ms: number) => {
    clearTimeout(e.timer);
    e.timer = setTimeout(() => { check(e); }, ms);
  };

  /** The stale check: no frame since `staleMs` ago makes the watch again. */
  const check = (e: Entry) => {
    e.timer = undefined;
    if (entries.get(e.key) !== e) return;
    const idle = Date.now() - e.lastAt;
    if (idle < staleMs) { schedule(e, staleMs - idle); return; }
    e.remake = true;
    sync(e);
  };

  const sync = (e: Entry) => {
    if (e.holders.size === 0) {
      clearTimeout(e.timer);
      if (entries.get(e.key) === e) entries.delete(e.key);
      // The watch in use goes now, even while a new one is being made (a wider width or a
      // stale re-watch); the one being made is let go once it answers.
      if (e.watchId !== undefined) unwatch(e.watchId);
      e.watchId = undefined;
      return;
    }
    if (disposed || link.state !== "connected") return;
    if (e.making) { e.again = true; return; }
    const width = widest(e);
    if (e.watchId !== undefined && e.width === width && !e.remake) return;
    e.making = true;
    e.remake = false;
    link.call("desktop.watch", { ...e.params, width } as never).then(
      (r) => {
        e.making = false;
        const old = e.watchId;
        if (e.holders.size === 0 || disposed) {
          unwatch(r.watch_id);
          if (old !== undefined) unwatch(old);
          return;
        }
        e.watchId = r.watch_id;
        e.width = width;
        e.lastAt = Date.now();
        byId.set(r.watch_id, e);
        if (old !== undefined && old !== r.watch_id) unwatch(old);
        schedule(e, staleMs);
        if (e.again) { e.again = false; sync(e); }
      },
      (err: unknown) => {
        e.making = false;
        if (e.holders.size === 0 || disposed) return;
        const ce = asCoreError(err);
        for (const h of [...e.holders.values()]) h.holder.onError?.(ce);
        e.remake = true;
        schedule(e, staleMs);
        if (e.again) { e.again = false; sync(e); }
      },
    );
  };

  const offFrame = link.onFrame((f) => {
    if (f.t !== "desktop.frame") return;
    const e = byId.get(f.watchId);
    if (!e || e.watchId !== f.watchId) return;
    e.lastAt = Date.now();
    for (const h of [...e.holders.values()]) h.holder.onFrame(f);
  });

  let wasConnected = link.state === "connected";
  const offState = link.onState((s) => {
    const now = s === "connected";
    if (wasConnected && !now) {
      // Core's watches died with the socket: nothing to unwatch.
      for (const e of entries.values()) {
        clearTimeout(e.timer);
        e.timer = undefined;
        if (e.watchId !== undefined) byId.delete(e.watchId);
        e.watchId = undefined;
      }
    }
    wasConnected = now;
    if (now) for (const e of [...entries.values()]) sync(e);
  });

  return {
    watch(target, o, holder) {
      const params = { ...targetParams(target), mode: o.mode };
      const key = JSON.stringify(params);
      let e = entries.get(key);
      if (!e) {
        e = { key, params, holders: new Map(), watchId: undefined, width: 0, making: false, again: false, remake: false, lastAt: Date.now(), timer: undefined };
        entries.set(key, e);
      }
      const entry = e;
      const id = Symbol("holder");
      entry.holders.set(id, { width: o.width, holder });
      sync(entry);
      return () => {
        if (!entry.holders.delete(id)) return;
        sync(entry);
      };
    },
    active: () => entries.size,
    watchIds: () => [...entries.values()].flatMap((e) => (e.watchId === undefined ? [] : [e.watchId])),
    dispose() {
      if (disposed) return;
      disposed = true;
      offFrame();
      offState();
      for (const e of [...entries.values()]) {
        e.holders.clear();
        sync(e);
      }
    },
  };
}
