/**
 * A small layer under a top-bar control (S01: the mode chip, the device group). It is a dialog
 * of the layer stack (dialog.ts): it rises from its control (MOTION §3.6), takes focus, Esc or a
 * click outside closes it, and focus goes back to the control.
 */
import { AnimatePresence, motion as m } from "motion/react";
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import { growFrom, motion } from "../design/motion";
import { useDialog } from "./dialog";
import { LayerPortal } from "./LayerPortal";
import * as s from "./shell.css";

export interface StatusPopoverProps {
  open: boolean;
  /** What it hangs under (its right edge lines up); a press inside it isn't "outside". */
  anchor: RefObject<HTMLElement | null>;
  /** The control that opened it: it grows from there and gets focus back. */
  from: RefObject<HTMLElement | null>;
  label: string;
  onClose: () => void;
  children: ReactNode;
}

export function StatusPopover({ open, ...rest }: StatusPopoverProps) {
  return (
    <LayerPortal>
      <AnimatePresence>{open && <Popover key="popover" {...rest} />}</AnimatePresence>
    </LayerPortal>
  );
}

function Popover({ anchor, from, label, onClose, children }: Omit<StatusPopoverProps, "open">) {
  const ref = useRef<HTMLDivElement>(null);
  // Placed before the dialog measures where it grows from.
  useLayoutEffect(() => {
    const el = ref.current;
    const a = anchor.current;
    if (!el || !a) return;
    const box = a.getBoundingClientRect();
    el.style.top = `${String(box.bottom)}px`;
    el.style.right = `${String(document.documentElement.clientWidth - box.right)}px`;
  }, [anchor]);
  const onKeyDown = useDialog({ ref, from, onClose });
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    const outside = (e: PointerEvent) => {
      const t = e.target;
      if (!(t instanceof Node) || ref.current?.contains(t) || anchor.current?.contains(t)) return;
      close.current();
    };
    document.addEventListener("pointerdown", outside, true);
    return () => { document.removeEventListener("pointerdown", outside, true); };
  }, [anchor]);
  return (
    <m.div
      ref={ref}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      className={s.statusPopover}
      initial={growFrom}
      animate={{ opacity: 1, scale: 1 }}
      exit={growFrom}
      transition={motion.card}
      onKeyDown={onKeyDown}
    >
      {children}
    </m.div>
  );
}
