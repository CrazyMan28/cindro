/**
 * Shared desktop watches (F12, FEATURES N.agent-desktop-mirror, ARCHITECTURE 4.5). Everyone who
 * wants one desktop at one mode shares one Core watch: the widest requested width wins. A watch
 * on a desktop that is up and sends no frame for 6 s is made again; one Core answered `up:false`
 * for waits (Core starts sending by itself when the desktop wakes). Errors are tried again with a
 * growing pause; `forbidden` and `bad_request` only for a new holder or after a reconnect. Every
 * watch is made again after a reconnect. The last holder leaving lets it go.
 */
import "../contractA/methods/desktop";
import { asCoreError, type CoreLink } from "../link/CoreLink";
import type { CoreError } from "../contractA/errors";
import type { DesktopFrame } from "./binaryFrame";

export const STALE_MS = 6000;
/** The longest pause between tries after an error (they double from `STALE_MS`). */
export const MAX_RETRY_MS = 60_000;
/** Codes that trying again on a timer cannot fix: a new holder or a reconnect tries again. */
const PERMANENT = new Set(["forbidden", "bad_request"]);
/** Codes that mean the socket went away: no error, the reconnect makes the watch again. */
const LINK_GONE = new Set(["offline", "closed"]);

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
  /** Why there is no watch (e.g. `no_agent_desktop`). A holder that joins later hears it too. */
  onError?(e: CoreError): void;
  /**
   * The picture stopped and frames should come again by themselves: the link dropped, no frame
   * came for 6 s, the desktop went to sleep, or a retry after an error worked.
   */
  onWaiting?(): void;
}

/** Lets go when called (calling it twice is fine); `setWidth` changes this holder's width. */
export interface WatchHandle {
  (): void;
  setWidth(width: number): void;
}

export interface DesktopWatches {
  /** Holds a watch until the returned handle is called. */
  watch(target: WatchTarget, opts: WatchOpts, holder: WatchHolder): WatchHandle;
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
  /** The desk Core named in its answer (matched against `desktop.changed`). */
  deskId: string | undefined;
  /** The width asked for, and the width Core granted (it clamps: thumb 96–320, live 96–1920). */
  asked: number;
  granted: number;
  making: boolean;
  /** Something changed while a watch was being made: look again when it answers. */
  again: boolean;
  /** Make a new watch even at the same width (no frames for 6 s, or a retry). */
  remake: boolean;
  /** Frames are expected (Core said `up`, or one came), so the 6 s check runs. */
  up: boolean;
  lastAt: number;
  timer: ReturnType<typeof setTimeout> | undefined;
  /** Errors in a row; the pause before the next try doubles with each. */
  failures: number;
  /** The last error, while waiting to try again (or for a new holder, when `blocked`). */
  error: CoreError | undefined;
  blocked: boolean;
}

function targetParams(t: WatchTarget): Record<string, unknown> {
  if (t.deskId !== undefined) return { desk_id: t.deskId };
  if (t.botId !== undefined) return { bot_id: t.botId };
  return { session_id: t.sessionId };
}

const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.length > 0;

/** Whether a `desktop.changed` is about the entry's desktop. */
function about(e: Entry, d: Record<string, unknown>): boolean {
  const p = e.params;
  if (nonEmpty(p.session_id) && d.session_id === p.session_id) return true;
  if (nonEmpty(p.bot_id) && d.bot_id === p.bot_id) return true;
  return nonEmpty(e.deskId) && d.desk_id === e.deskId;
}

/** Whether `width` needs a new watch, given what Core granted for the width asked last. */
function needsWidth(e: Entry, width: number): boolean {
  if (e.granted < e.asked) return width < e.granted; // capped: any wider is the same
  if (e.granted > e.asked) return width > e.granted; // raised to the floor: any narrower is the same
  return width !== e.asked;
}

export function createDesktopWatches(link: CoreLink, opts: { staleMs?: number } = {}): DesktopWatches {
  const staleMs = opts.staleMs ?? STALE_MS;
  const entries = new Map<string, Entry>();
  const byId = new Map<string, Entry>();
  let disposed = false;
  /** Bumped when the link drops: an answer for an older socket is not kept. */
  let epoch = 0;

  const unwatch = (id: string) => {
    byId.delete(id);
    if (link.state === "connected") link.call("desktop.unwatch", { watch_id: id }).catch(() => undefined);
  };

  const widest = (e: Entry) => Math.max(...[...e.holders.values()].map((h) => h.width));
  const holdersOf = (e: Entry) => [...e.holders.values()].map((h) => h.holder);
  const waiting = (e: Entry) => {
    for (const h of holdersOf(e)) h.onWaiting?.();
  };

  const stopTimer = (e: Entry) => {
    clearTimeout(e.timer);
    e.timer = undefined;
  };
  const schedule = (e: Entry, ms: number, fn: (e: Entry) => void) => {
    clearTimeout(e.timer);
    e.timer = setTimeout(() => {
      e.timer = undefined;
      if (entries.get(e.key) === e) fn(e);
    }, ms);
  };

  /** The stale check: a desktop that is up and sent no frame for `staleMs` gets a new watch. */
  const check = (e: Entry) => {
    if (!e.up) return;
    const idle = Date.now() - e.lastAt;
    if (idle < staleMs) { schedule(e, staleMs - idle, check); return; }
    e.remake = true;
    waiting(e);
    sync(e);
  };

  const retry = (e: Entry) => {
    e.error = undefined;
    e.remake = true;
    sync(e);
  };

  const release = (e: Entry) => {
    stopTimer(e);
    if (entries.get(e.key) === e) entries.delete(e.key);
    // The watch in use goes now, even while a new one is being made (a wider width or a
    // stale re-watch); the one being made is let go once it answers.
    if (e.watchId !== undefined) unwatch(e.watchId);
    e.watchId = undefined;
  };

  const sync = (e: Entry) => {
    if (e.holders.size === 0) { release(e); return; }
    // An error waits for its retry (or, when blocked, for a new holder or a reconnect).
    if (disposed || link.state !== "connected" || e.error) return;
    if (e.making) { e.again = true; return; }
    const width = widest(e);
    if (e.watchId !== undefined && !e.remake && !needsWidth(e, width)) return;
    make(e, width);
  };

  const make = (e: Entry, width: number) => {
    const at = epoch;
    e.making = true;
    e.remake = false;
    link.call("desktop.watch", { ...e.params, width } as never).then(
      (r) => {
        // That socket is gone, and Core's watches with it.
        if (at !== epoch) return;
        e.making = false;
        if (e.holders.size === 0 || disposed) { unwatch(r.watch_id); return; }
        const old = e.watchId;
        const recovered = e.failures > 0;
        e.watchId = r.watch_id;
        e.deskId = r.desk_id;
        e.asked = width;
        e.granted = r.width;
        e.failures = 0;
        e.up = r.up !== false;
        e.lastAt = Date.now();
        byId.set(r.watch_id, e);
        if (old !== undefined && old !== r.watch_id) unwatch(old);
        if (e.up) schedule(e, staleMs, check);
        else stopTimer(e);
        if (recovered) waiting(e);
        if (e.again) { e.again = false; sync(e); }
      },
      (err: unknown) => {
        if (at !== epoch) return;
        e.making = false;
        if (e.holders.size === 0 || disposed) return;
        const ce = asCoreError(err);
        // Cut off by a disconnect: no error; the reconnect makes it again.
        if (link.state !== "connected" || LINK_GONE.has(ce.code)) return;
        e.again = false;
        e.error = ce;
        e.failures++;
        for (const h of holdersOf(e)) h.onError?.(ce);
        if (PERMANENT.has(ce.code)) {
          e.blocked = true;
          stopTimer(e);
          return;
        }
        schedule(e, Math.min(staleMs * 2 ** (e.failures - 1), MAX_RETRY_MS), retry);
      },
    );
  };

  const offFrame = link.onFrame((f) => {
    if (f.t !== "desktop.frame") return;
    const e = byId.get(f.watchId);
    if (!e || e.watchId !== f.watchId) return;
    e.lastAt = Date.now();
    if (!e.up) {
      // The desktop woke: from now on no frame for 6 s is stale.
      e.up = true;
      schedule(e, staleMs, check);
    }
    for (const h of holdersOf(e)) h.onFrame(f);
  });

  const offEvent = link.onEvent((ev) => {
    if (ev.event !== "desktop.changed" || typeof ev.data !== "object" || ev.data === null) return;
    const d = ev.data as Record<string, unknown>;
    if (typeof d.up !== "boolean") return;
    for (const e of entries.values()) {
      if (e.watchId === undefined || !about(e, d)) continue;
      if (d.up && !e.up) {
        e.up = true;
        e.lastAt = Date.now();
        schedule(e, staleMs, check);
      } else if (!d.up && e.up) {
        // Core pauses the frames while the desktop sleeps and resumes them by itself.
        e.up = false;
        stopTimer(e);
        waiting(e);
      }
    }
  });

  let wasConnected = link.state === "connected";
  const offState = link.onState((s) => {
    const now = s === "connected";
    if (wasConnected && !now) {
      // The socket is gone, and Core's watches with it: nothing to unwatch. (A TauriLink window
      // that closes while others keep the socket has its watches let go by Rust's Link::close.)
      epoch++;
      for (const e of entries.values()) {
        stopTimer(e);
        if (e.watchId !== undefined) byId.delete(e.watchId);
        e.watchId = undefined;
        e.making = false;
        e.again = false;
        e.error = undefined;
        e.blocked = false;
        e.failures = 0;
        waiting(e);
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
        e = {
          key, params, holders: new Map(), watchId: undefined, deskId: undefined, asked: 0, granted: 0, making: false, again: false,
          remake: false, up: false, lastAt: Date.now(), timer: undefined, failures: 0, error: undefined, blocked: false,
        };
        entries.set(key, e);
      }
      const entry = e;
      const id = Symbol("holder");
      entry.holders.set(id, { width: o.width, holder });
      if (entry.blocked) {
        // A new holder tries a refused watch again.
        entry.blocked = false;
        entry.error = undefined;
        entry.remake = true;
      } else if (entry.error) {
        holder.onError?.(entry.error);
      }
      sync(entry);
      const release = () => {
        if (!entry.holders.delete(id)) return;
        sync(entry);
      };
      return Object.assign(release, {
        setWidth(width: number) {
          const h = entry.holders.get(id);
          if (!h || h.width === width) return;
          h.width = width;
          sync(entry);
        },
      });
    },
    active: () => entries.size,
    watchIds: () => [...entries.values()].flatMap((e) => (e.watchId === undefined ? [] : [e.watchId])),
    dispose() {
      if (disposed) return;
      disposed = true;
      offFrame();
      offEvent();
      offState();
      for (const e of [...entries.values()]) {
        e.holders.clear();
        sync(e);
      }
    },
  };
}
