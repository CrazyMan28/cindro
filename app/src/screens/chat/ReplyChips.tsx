import { AnimatePresence, motion as m } from "motion/react";
import { pages } from "../../copy/strings";
import { motion } from "../../design/motion";
import * as s from "./chat.css";

/**
 * Up to 4 suggested replies. A tapped one morphs into your bubble (shared layoutId) and is sent;
 * the others fade out (`shown` turns false while it is on its way).
 */
export function ReplyChips({ chips, shown, onPick }: { chips: readonly string[]; shown: boolean; onPick: (text: string) => void }) {
  return (
    <div role="group" aria-label={pages.chat.replies} className={s.chips}>
      <AnimatePresence initial={false}>
        {shown &&
          chips.map((c) => (
            <m.button
              key={c}
              layoutId={`reply:${c}`}
              type="button"
              className={s.chip}
              exit={{ opacity: 0 }}
              transition={motion.fade}
              onClick={() => { onPick(c); }}
            >
              {c}
            </m.button>
          ))}
      </AnimatePresence>
    </div>
  );
}
