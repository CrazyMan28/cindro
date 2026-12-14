/** L01: a small layer (the apps drawer, the limits) closes on a press outside it and its opener. */
import { useEffect, useRef, type RefObject } from "react";

export function useOutsidePress(box: RefObject<HTMLElement | null>, opener: RefObject<HTMLElement | null>, onOutside: () => void): void {
  const fn = useRef(onOutside);
  useEffect(() => {
    fn.current = onOutside;
  }, [onOutside]);
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const at = e.target;
      if (!(at instanceof Node)) return;
      if (box.current?.contains(at) || opener.current?.contains(at)) return;
      fn.current();
    };
    document.addEventListener("pointerdown", onDown);
    return () => { document.removeEventListener("pointerdown", onDown); };
  }, [box, opener]);
}
