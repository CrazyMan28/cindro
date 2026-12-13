/** The layer stack's context and hook (layers.tsx mounts the provider). */
import { createContext, useContext, useEffect, useRef } from "react";

export type Close = () => void;

export interface Stack {
  push(close: { current: Close }): () => void;
}

export const LayerContext = createContext<Stack | null>(null);

/** While mounted, this layer is on top until a newer one opens; Esc calls `onClose`. */
export function useLayer(onClose: Close, open = true): void {
  const stack = useContext(LayerContext);
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => (open && stack ? stack.push(close) : undefined), [stack, open]);
}
