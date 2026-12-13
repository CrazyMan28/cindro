/**
 * F12: `useDesktopFrames` ties a shared desktop watch to a portal canvas (ARCHITECTURE 4.5).
 * While one frame decodes, only the newest waits; the ones between are dropped. Bitmaps are
 * closed once drawn.
 */
import { useEffect, useState } from "react";
import type { CoreError } from "../protocol/contractA/errors";
import { decodeFrame, drawFrame, type DecodedFrame, type DesktopFrame } from "../protocol/frames/binaryFrame";
import { createDesktopWatches, type DesktopWatches, type WatchOpts, type WatchTarget } from "../protocol/frames/watches";
import type { CoreLink } from "../protocol/link/CoreLink";
import { useCanvasPortals } from "../ui/canvasPortal";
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
  const key = JSON.stringify([portalKey, sessionId, botId, deskId, width, mode]);
  const [seen, setSeen] = useState<{ key: string; value: DesktopFramesState }>({ key, value: WAITING });

  useEffect(() => {
    if (!link) return;
    let cancelled = false;
    /** Read through a call: the effect's cleanup sets it while a decode is awaited. */
    const stopped = () => cancelled;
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
          setSeen((s) => (s.key === key && s.value.state === "live" ? s : { key, value: { state: "live" } }));
        } catch {
          // A frame that does not decode is skipped; the next one may.
        }
      }
      busy = false;
    };
    const off = watchesFor(link).watch({ sessionId, botId, deskId }, { width, mode }, {
      onFrame: (f) => {
        next = f;
        if (!busy) void pump();
      },
      onError: (error) => { setSeen({ key, value: { state: "error", error } }); },
    });
    return () => {
      cancelled = true;
      off();
    };
  }, [link, portals, portalKey, sessionId, botId, deskId, width, mode, decode, key]);

  return seen.key === key ? seen.value : WAITING;
}
