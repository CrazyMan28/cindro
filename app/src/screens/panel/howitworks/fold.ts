/**
 * How it works' folds (P02): an opener that stays mounted with aria-expanded, the focus moved into
 * what opens and given back to the opener when it closes, and Esc that closes only the editor.
 */
import { type KeyboardEvent, type RefObject, useCallback, useEffect, useId, useRef, useState } from "react";

/**
 * An opener that stays put: open moves the focus into what unfolds (its first field), and closing
 * (Cancel, Save, Esc) gives the focus back to the opener, found by its `id`.
 */
export interface Fold {
  open: boolean;
  id: string;
  toggle: () => void;
  show: () => void;
  close: () => void;
}
export function useFold(): Fold {
  const [open, setOpen] = useState(false);
  const id = useId();
  const close = useCallback(() => {
    setOpen(false);
    document.getElementById(id)?.focus();
  }, [id]);
  const show = useCallback(() => { setOpen(true); }, []);
  const toggle = useCallback(() => { setOpen((o) => !o); }, []);
  return { open, id, toggle, show, close };
}

/** Focuses the element on mount (the first field of an editor that just opened). */
export function useFirstFocus<T extends HTMLElement>(): RefObject<T | null> {
  const ref = useRef<T>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  return ref;
}

/** Esc inside an editor closes it (and only it: the sheet around it stays). */
export const escCloses = (close: () => void) => (e: KeyboardEvent) => {
  if (e.key !== "Escape") return;
  e.stopPropagation();
  close();
};
