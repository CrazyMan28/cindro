/** F12 canvas portal components (see canvasPortal.ts). */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { CanvasPortalContext, createCanvasPortals, useCanvasPortals } from "./canvasPortal";
import * as s from "./canvasPortal.css";

export function CanvasPortalProvider({ children }: { children: ReactNode }) {
  const [portals] = useState(createCanvasPortals);
  useEffect(() => () => { portals.dispose(); }, [portals]);
  return <CanvasPortalContext.Provider value={portals}>{children}</CanvasPortalContext.Provider>;
}

/** Shows the key's canvas here. `label` names the picture for screen readers. */
export function CanvasSlot({ portalKey, label, className }: { portalKey: string; label: string; className?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const portals = useCanvasPortals();
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    return portals.claim(portalKey, el, label);
  }, [portals, portalKey, label]);
  return <div ref={host} className={className ?? s.slot} data-canvas-slot={portalKey} />;
}
