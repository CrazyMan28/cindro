/** F12 canvas portal components (see canvasPortal.ts). */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { CanvasPortalContext, createCanvasPortals, useCanvasPortals, type ClaimHandle } from "./canvasPortalStore";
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
  const claim = useRef<ClaimHandle | undefined>(undefined);
  const named = useRef(label);
  // A new label renames the claim in place; re-claiming would move this slot to the top. (Runs
  // before the claim below, so a first claim takes the current label.)
  useLayoutEffect(() => {
    named.current = label;
    claim.current?.setLabel(label);
  }, [label]);
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const c = portals.claim(portalKey, el, named.current);
    claim.current = c;
    return () => {
      claim.current = undefined;
      c();
    };
  }, [portals, portalKey]);
  return <div ref={host} className={className ?? s.slot} data-canvas-slot={portalKey} />;
}
