/** The layer stack's context and hook (layers.tsx mounts the provider). */
import { useIsPresent } from "motion/react";
import { createContext, useContext, useEffect, useRef } from "react";

export type Close = () => void;

export interface Stack {
  push(close: { current: Close }): () => void;
}

export const LayerContext = createContext<Stack | null>(null);

/**
 * While mounted, this layer is on top until a newer one opens; Esc calls `onClose`. A layer on
 * its way out (an exit animation under AnimatePresence) leaves the stack at once, so the next Esc
 * reaches the layer under it.
 */
export function useLayer(onClose: Close, open = true): void {
  const stack = useContext(LayerContext);
  const present = useIsPresent();
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  const live = open && present;
  useEffect(() => (live && stack ? stack.push(close) : undefined), [stack, live]);
}

/**
 * Where open layers render (PLAN F09): a host at the end of the frame, outside the bars' own
 * stacking contexts, so a sheet or dialog sits above the top bar, the compact strip, the
 * floating ask and the bottom bar. `undefined` outside the frame (layers render in place);
 * `null` until the host has mounted.
 */
export const LayerHostContext = createContext<HTMLElement | null | undefined>(undefined);

export function useLayerHost(): HTMLElement | null | undefined {
  return useContext(LayerHostContext);
}
