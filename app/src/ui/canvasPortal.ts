/**
 * F12 canvas portal (DESIGN shared element #5, ARCHITECTURE 4.5). One `<canvas>` per key lives
 * outside React. A slot borrows it with appendChild, so moving between slots never remounts it
 * and it keeps its pixels. Claims stack: when the newest slot lets go, the one before gets it
 * back; with no slot it waits in a hidden park, still in the document. A frame source holds the
 * key while it draws; of several, only the highest-ranked draws. With no claim and no hold for
 * `FREE_AFTER_MS` the canvas is freed (sized 0×0 and forgotten), so its pixels do not pile up.
 */
import { createContext, useContext } from "react";
import { wait } from "../design/motion";
import * as s from "./canvasPortal.css";

/** How long a canvas nobody claims or holds keeps its pixels (a remount or a route change). */
export const FREE_AFTER_MS = wait("canvasFree");

/** Lets go of a claim when called (twice is fine); `setLabel` renames it in place. */
export interface ClaimHandle {
  (): void;
  setLabel(label: string): void;
}

/** Lets go of a hold when called (twice is fine). */
export interface CanvasHold {
  (): void;
  /** Whether this source draws now: the highest rank, the first on a tie. */
  drawing(): boolean;
  setRank(rank: number): void;
}

export interface CanvasPortals {
  /** The canvas for `key`, made on first use. */
  canvas(key: string): HTMLCanvasElement;
  /** Shows the key's canvas in `host` until the returned function is called. */
  claim(key: string, host: HTMLElement, label: string): ClaimHandle;
  /** A frame source keeps the key's canvas while it draws (e.g. rank = width, live above thumb). */
  hold(key: string, rank?: number): CanvasHold;
  /** Removes the park and frees every canvas. */
  dispose(): void;
}

interface Claim {
  host: HTMLElement;
  label: string;
}

interface Hold {
  rank: number;
}

export function createCanvasPortals(doc: Document = document): CanvasPortals {
  const canvases = new Map<string, HTMLCanvasElement>();
  const claims = new Map<string, Claim[]>();
  const holds = new Map<string, Hold[]>();
  const freeing = new Map<string, ReturnType<typeof setTimeout>>();
  let parkEl: HTMLElement | undefined;

  const park = (): HTMLElement => {
    if (!parkEl?.isConnected) {
      parkEl = doc.createElement("div");
      parkEl.className = s.park;
      parkEl.dataset.canvasPark = "";
      parkEl.setAttribute("aria-hidden", "true");
      doc.body.appendChild(parkEl);
    }
    return parkEl;
  };

  const free = (key: string) => {
    clearTimeout(freeing.get(key));
    freeing.delete(key);
    const c = canvases.get(key);
    if (!c) return;
    canvases.delete(key);
    c.width = 0;
    c.height = 0;
    c.remove();
  };

  /** Frees the key's canvas after the grace, unless a claim or a hold comes first. */
  const settle = (key: string) => {
    const used = (claims.get(key)?.length ?? 0) + (holds.get(key)?.length ?? 0) > 0;
    clearTimeout(freeing.get(key));
    freeing.delete(key);
    if (!used && canvases.has(key)) freeing.set(key, setTimeout(() => { free(key); }, FREE_AFTER_MS));
  };

  const canvas = (key: string): HTMLCanvasElement => {
    let c = canvases.get(key);
    if (!c) {
      c = doc.createElement("canvas");
      c.className = s.canvas;
      c.setAttribute("role", "img");
      canvases.set(key, c);
      // Always in the document: in a slot, or in the park.
      park().appendChild(c);
      settle(key);
    }
    return c;
  };

  const show = (key: string) => {
    const c = canvas(key);
    const top = claims.get(key)?.at(-1);
    if (top) {
      c.setAttribute("aria-label", top.label);
      if (c.parentElement !== top.host) top.host.appendChild(c);
    } else if (!parkEl?.isConnected || c.parentElement !== parkEl) {
      park().appendChild(c);
    }
  };

  const remove = <T>(map: Map<string, T[]>, key: string, item: T): boolean => {
    const list = map.get(key) ?? [];
    const i = list.indexOf(item);
    if (i < 0) return false;
    list.splice(i, 1);
    if (list.length === 0) map.delete(key);
    return true;
  };

  return {
    canvas,
    claim(key, host, label) {
      const claim: Claim = { host, label };
      claims.set(key, [...(claims.get(key) ?? []), claim]);
      show(key);
      settle(key);
      const release = () => {
        if (!remove(claims, key, claim)) return;
        if (canvases.has(key)) show(key);
        settle(key);
      };
      return Object.assign(release, {
        setLabel(next: string) {
          claim.label = next;
          if (claims.get(key)?.at(-1) === claim) canvases.get(key)?.setAttribute("aria-label", next);
        },
      });
    },
    hold(key, rank = 0) {
      const h: Hold = { rank };
      holds.set(key, [...(holds.get(key) ?? []), h]);
      settle(key);
      const release = () => {
        if (remove(holds, key, h)) settle(key);
      };
      return Object.assign(release, {
        drawing() {
          const list = holds.get(key) ?? [];
          if (!list.includes(h)) return false;
          return list.every((o) => o === h || o.rank < h.rank || (o.rank === h.rank && list.indexOf(o) > list.indexOf(h)));
        },
        setRank(next: number) {
          h.rank = next;
        },
      });
    },
    dispose() {
      for (const key of [...canvases.keys()]) free(key);
      for (const t of freeing.values()) clearTimeout(t);
      freeing.clear();
      parkEl?.remove();
      parkEl = undefined;
    },
  };
}

let fallback: CanvasPortals | undefined;

export const CanvasPortalContext = createContext<CanvasPortals | null>(null);

/** The app's portals (CanvasPortalProvider), or one shared set when there is no provider. */
export function useCanvasPortals(): CanvasPortals {
  const p = useContext(CanvasPortalContext);
  if (p) return p;
  fallback ??= createCanvasPortals();
  return fallback;
}
