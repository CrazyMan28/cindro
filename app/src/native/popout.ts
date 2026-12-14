// A card's pop-out window (L03, N.widget-popout): Rust opens it (`popout_open`,
// src-tauri/src/desktop/popout.rs) and it shares the Rust-owned link. Outside the desktop app
// there is none, and the Pop out button hides.
import type { TauriIpc } from "./ipc";

export interface PopoutCard { sessionId: string; cardId: string; title: string; }
export interface PopoutNative { open: (card: PopoutCard) => Promise<boolean>; }

/** The desktop app's pop-out: asks Rust; a refusal is false. */
export function tauriPopout(ipc: Pick<TauriIpc, "invoke" | "listen">): PopoutNative {
  return {
    open: async (card) => {
      try {
        await ipc.invoke("popout_open", { sessionId: card.sessionId, cardId: card.cardId, title: card.title });
        return true;
      } catch {
        return false;
      }
    },
  };
}

let installed: PopoutNative | undefined;
const listeners = new Set<() => void>();

/** main.tsx installs the desktop app's pop-out; tests install a fake (or undefined to remove). */
export function installPopout(p: PopoutNative | undefined): void {
  installed = p;
  for (const fn of listeners) fn();
}

export const popoutNative = (): PopoutNative | undefined => installed;
export function onPopoutChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Closes this pop-out window: Tauri's own close in the desktop app, else the page's. */
export async function closeThisWindow(): Promise<void> {
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().close();
    return;
  }
  window.close();
}
