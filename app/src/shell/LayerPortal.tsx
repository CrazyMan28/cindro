/** Renders an open layer into the frame's layer host (layerStack.ts), above every bar. */
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { useLayerHost } from "./layerStack";

export function LayerPortal({ children }: { children: ReactNode }) {
  const host = useLayerHost();
  if (host === undefined) return <>{children}</>;
  if (host === null) return null;
  return createPortal(children, host);
}
