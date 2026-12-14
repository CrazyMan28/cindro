import { motion as m } from "motion/react";
import type { ReactNode } from "react";
import { motion } from "../design/motion";
import { useReducedMotion } from "../shell/useReducedMotion";
import { shared as box } from "./face.css";

/**
 * A bot's face as a shared element (DESIGN §7.4 #1-#2, MOTION §3 "Face → bot page"): it carries
 * `face:<botId>`, so the face you tapped grows into the chat header (and Back runs it in reverse).
 * Only one copy of a face on a page may carry it (`shared={false}` on the others). Under reduced
 * motion there is no shared move: the face fades in where it lands.
 */
export function SharedFace({ botId, shared = true, children }: { botId: string; shared?: boolean; children: ReactNode }) {
  const reduced = useReducedMotion();
  if (!shared) return <span className={box}>{children}</span>;
  const id = `face:${botId}`;
  if (reduced) {
    return (
      <m.span className={box} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={motion.fade}>
        {children}
      </m.span>
    );
  }
  return (
    <m.span className={box} layoutId={id} data-shared={id} transition={motion.big}>
      {children}
    </m.span>
  );
}
