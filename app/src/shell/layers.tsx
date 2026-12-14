/**
 * The layer stack (DESIGN §3.5, BRIEF §4): sheets, dialogs and the ask overlay register here.
 * Esc closes the top one only, and never stops work: STOP is its own hold button.
 */
import { type ReactNode, useEffect, useState } from "react";
import { type Close, LayerContext, type Stack } from "./layerStack";

export function LayerProvider({ children }: { children: ReactNode }) {
  const [layers] = useState<{ current: Close }[]>(() => []);
  const [api] = useState<Stack>(() => ({
    push(close) {
      layers.push(close);
      return () => {
        const i = layers.lastIndexOf(close);
        if (i >= 0) layers.splice(i, 1);
      };
    },
  }));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const top = layers.at(-1);
      if (!top) return;
      e.preventDefault();
      top.current();
    };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); };
  }, [layers]);

  return <LayerContext value={api}>{children}</LayerContext>;
}
