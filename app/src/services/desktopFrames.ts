/**
 * F12: `useDesktopFrames` ties a shared desktop watch to a portal canvas (ARCHITECTURE 4.5).
 * While one frame decodes, only the newest waits; the ones between are dropped. Bitmaps are
 * closed once drawn. A width change goes to the watch in place (no unwatch, no "waiting"). Of
 * several hooks on one portal key only the highest-ranked (live over thumb, then the widest)
 * decodes and draws; the others still report the picture as live.
 */
import { useEffect, useRef, useState } from "react";
import type { CoreError } from "../protocol/contractA/errors";
import { decodeFrame, drawFrame, type DecodedFrame, type DesktopFrame } from "../protocol/frames/binaryFrame";
import { createDesktopWatches, type DesktopWatches, type WatchHandle, type WatchOpts, type WatchTarget } from "../protocol/frames/watches";
import type { CoreLink } from "../protocol/link/CoreLink";
import { useCanvasPortals, type CanvasHold } from "../ui/canvasPortalStore";
import { useServices } from "./services";

export type FrameDecoder = (f: DesktopFrame) => Promise<DecodedFrame>;

export type DesktopFramesState = { state: "waiting" } | { state: "live" } | { state: "error"; error: CoreError };

const perLink = new WeakMap<CoreLink, DesktopWatches>();

/** One set of shared watches per link. */
export function watchesFor(link: CoreLink): DesktopWatches {
  let w = perLink.get(link);
  if (!w) {
    w = createDesktopWatches(link);
    perLink.set(link, w);
  }
  return w;
}

const WAITING: DesktopFramesState = { state: "waiting" };
const LIVE: DesktopFramesState = { state: "live" };
/** Live outranks any thumbnail width when two hooks share a portal key. */
const LIVE_RANK = 100_000;
const rankOf = (mode: WatchOpts["mode"], width: number) => (mode === "live" ? LIVE_RANK : 0) + width;

export function useDesktopFrames(
  portalKey: string,
  target: WatchTarget,
  opts: WatchOpts,
  deps: { decode?: FrameDecoder } = {},
): DesktopFramesState {
  const { link } = useServices();
  const portals = useCanvasPortals();
  const decode = deps.decode ?? decodeFrame;
  const { sessionId, botId, deskId } = target;
  const { width, mode } = opts;
  // The width is not part of the key: a resize keeps the watch and what it shows.
  const key = JSON.stringify([portalKey, sessionId, botId, deskId, mode]);
  const [seen, setSeen] = useState<{ key: string; value: DesktopFramesState }>({ key, value: WAITING });
  const handles = useRef<{ watch: WatchHandle; hold: CanvasHold } | undefined>(undefined);
  const widthNow = useRef(width);

  // Runs before the watch effect below, so a first watch takes the current width.
  useEffect(() => {
    widthNow.current = width;
    handles.current?.watch.setWidth(width);
    handles.current?.hold.setRank(rankOf(mode, width));
  }, [width, mode]);

  useEffect(() => {
    if (!link) return;
    let cancelled = false;
    /** Read through a call: the effect's cleanup sets it while a decode is awaited. */
    const stopped = () => cancelled;
    const show = (value: DesktopFramesState) => {
      setSeen((s) => (s.key === key && s.value === value ? s : { key, value }));
    };
    const hold = portals.hold(portalKey, rankOf(mode, widthNow.current));
    let busy = false;
    let next: DesktopFrame | undefined;
    const pump = async () => {
      busy = true;
      while (next && !stopped()) {
        const f = next;
        next = undefined;
        try {
          const bitmap = await decode(f);
          if (stopped()) { bitmap.close(); break; }
          drawFrame(portals.canvas(portalKey), bitmap);
          show(LIVE);
        } catch {
          // A frame that does not decode is skipped; the next one may.
        }
      }
      busy = false;
    };
    const watch = watchesFor(link).watch({ sessionId, botId, deskId }, { width: widthNow.current, mode }, {
      onFrame: (f) => {
        // Another hook on this key draws it: the picture is live, but only one decodes.
        if (!hold.drawing()) { show(LIVE); return; }
        next = f;
        if (!busy) void pump();
      },
      onError: (error) => { setSeen({ key, value: { state: "error", error } }); },
      onWaiting: () => { show(WAITING); },
    });
    handles.current = { watch, hold };
    return () => {
      cancelled = true;
      handles.current = undefined;
      watch();
      hold();
    };
  }, [link, portals, portalKey, sessionId, botId, deskId, mode, decode, key]);

  return seen.key === key ? seen.value : WAITING;
}
