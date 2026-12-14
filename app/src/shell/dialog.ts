/**
 * What every frame layer (the Cindro sheet, the Ask dialog) does as a dialog (MOTION §3.6, §4):
 * it grows from the control that opened it, takes focus, keeps Tab inside, leaves the Esc stack
 * the moment it starts to leave, and gives focus back to where it came from.
 */
import { useIsPresent } from "motion/react";
import { type KeyboardEvent, type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import { useLayer } from "./layerStack";

const FOCUSABLE = 'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** The dialog's own focusable controls, in tab order. */
function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)];
}

/**
 * Sets the dialog's transform origin to the centre of its trigger (measured without the
 * dialog's own transform), so a scale from small reads as "it came from there".
 */
function growFrom(el: HTMLElement, from: HTMLElement | null) {
  if (!from) return;
  const prev = el.style.transform;
  el.style.transform = "none";
  const box = el.getBoundingClientRect();
  el.style.transform = prev;
  const t = from.getBoundingClientRect();
  const x = t.left + t.width / 2 - box.left;
  const y = t.top + t.height / 2 - box.top;
  el.style.transformOrigin = `${String(x)}px ${String(y)}px`;
}

export interface DialogOpts {
  /** The dialog element. */
  ref: RefObject<HTMLElement | null>;
  /** The control it grows from, which gets focus back when it closes. */
  from: RefObject<HTMLElement | null>;
  /** What takes focus first (else the first control). */
  initial?: () => HTMLElement | null;
  /** False when what closed it put focus somewhere on purpose (S10: an Ask pick); default true. */
  returnFocus?: () => boolean;
  onClose: () => void;
}

/** Returns the dialog's keydown handler (the Tab trap). */
export function useDialog({ ref, from, initial, returnFocus, onClose }: DialogOpts): (e: KeyboardEvent) => void {
  const present = useIsPresent();
  useLayer(onClose);
  const first = useRef(initial);
  const giveBack = useRef(returnFocus);
  useEffect(() => {
    first.current = initial;
    giveBack.current = returnFocus;
  });

  useLayoutEffect(() => {
    const el = ref.current;
    if (el) growFrom(el, from.current);
  }, [ref, from]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const opener = from.current;
    const back = document.activeElement instanceof HTMLElement && !el.contains(document.activeElement) ? document.activeElement : null;
    (first.current?.() ?? focusables(el)[0] ?? el).focus();
    return () => {
      const target = opener ?? back;
      // Only when focus would otherwise be lost (it was in the dialog, or nowhere).
      const lost = document.activeElement === null || document.activeElement === document.body || el.contains(document.activeElement);
      if (target?.isConnected && lost && (giveBack.current?.() ?? true)) target.focus();
    };
  }, [ref, from]);

  useEffect(() => {
    if (present) return;
    const el = ref.current;
    const target = from.current;
    if (!el || !el.contains(document.activeElement)) return;
    if ((giveBack.current?.() ?? true)) {
      if (target?.isConnected) target.focus();
    } else {
      // Leave the closing dialog without landing on the control that opened it.
      (document.activeElement as HTMLElement | null)?.blur();
    }
  }, [present, ref, from]);

  return (e) => {
    if (e.key !== "Tab" || !ref.current) return;
    const all = focusables(ref.current);
    const head = all[0];
    const tail = all.at(-1);
    if (!head || !tail) return;
    if (e.shiftKey && document.activeElement === head) {
      e.preventDefault();
      tail.focus();
    } else if (!e.shiftKey && document.activeElement === tail) {
      e.preventDefault();
      head.focus();
    }
  };
}
