import { ChevronDown } from "lucide-react";
import { AnimatePresence, motion as m } from "motion/react";
import { useId, useState } from "react";
import { motion } from "../../design/motion";
import { tokens } from "../../design/tokens";
import { useLiveNow } from "../../services/chat";
import * as s from "./chat.css";
import { thinkingLabel, type ThinkingItem } from "./threadModel";

/**
 * "Thinking… Ns" while the bot thinks, then "Thought for Ns"; opens to what it thought. The live
 * count runs on this app's clock from when the first chunk came (never Core's clock against
 * ours); once the reply streams, or the turn moved on, it freezes on Core's own timestamps.
 */
export function ThinkingBlock({ item, live }: { item: ThinkingItem; live: boolean }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const counting = live && item.end === undefined;
  const now = useLiveNow(counting);
  const label = counting
    ? thinkingLabel({ start: item.startAt ?? item.start, end: undefined }, now)
    : thinkingLabel({ start: item.start, end: item.end ?? item.last }, 0);
  return (
    <div>
      <button type="button" className={s.thinking} aria-expanded={open} aria-controls={id} onClick={() => { setOpen((o) => !o); }}>
        <span className={counting ? s.thinkingLive : undefined}>{label}</span>
        <ChevronDown className={s.chevron} size={tokens.size.glyph} aria-hidden="true" />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          // Opacity and a small rise only (MOTION §2): the row re-measures to its new height.
          <m.p
            id={id}
            className={s.thinkingText}
            initial={{ opacity: 0, y: -tokens.motion.nudge * 2 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={motion.fade}
          >
            {item.text}
          </m.p>
        )}
      </AnimatePresence>
    </div>
  );
}
