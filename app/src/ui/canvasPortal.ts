/**
 * F12 canvas portal (DESIGN shared element #5, ARCHITECTURE 4.5). One `<canvas>` per key lives
 * outside React. A slot borrows it with appendChild, so moving between slots never remounts it
 * and it keeps its pixels. Claims stack: when the newest slot lets go, the one before gets it
 * back; with no slot it waits in a hidden park, still in the document.
 */
import { createContext, useContext } from "react";
import * as s from "./canvasPortal.css";

export interface CanvasPortals {
  /** The canvas for `key`, made on first use. */
  canvas(key: string): HTMLCanvasElement;
  /** Shows the key's canvas in `host` until the returned function is called. */
  claim(key: string, host: HTMLElement, label: string): () => void;
  /** Removes the park (the canvases stay with whoever holds them). */
  dispose(): void;
}

interface Claim {
  host: HTMLElement;
  label: string;
}

export function createCanvasPortals(doc: Document = document): CanvasPortals {
  const canvases = new Map<string, HTMLCanvasElement>();
  const claims = new Map<string, Claim[]>();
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

  const canvas = (key: string): HTMLCanvasElement => {
    let c = canvases.get(key);
    if (!c) {
      c = doc.createElement("canvas");
      c.className = s.canvas;
      c.setAttribute("role", "img");
      canvases.set(key, c);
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

  return {
    canvas,
    claim(key, host, label) {
      const claim: Claim = { host, label };
      claims.set(key, [...(claims.get(key) ?? []), claim]);
      show(key);
      return () => {
        const list = claims.get(key) ?? [];
        const i = list.indexOf(claim);
        if (i < 0) return;
        list.splice(i, 1);
        if (list.length === 0) claims.delete(key);
        show(key);
      };
    },
    dispose() {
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
