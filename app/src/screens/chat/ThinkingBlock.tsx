import { AnimatePresence, motion as m } from "motion/react";
import { useId, useState } from "react";
import { motion } from "../../design/motion";
import { useLiveNow } from "../../services/chat";
import * as s from "./chat.css";
import { thinkingLabel, type ThinkingItem } from "./thread";

/** "Thinking… Ns" while live, then "Thought for Ns"; opens to what the bot thought. */
export function ThinkingBlock({ item, live }: { item: ThinkingItem; live: boolean }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const counting = live && item.end === undefined;
  const now = useLiveNow(counting);
  const label = thinkingLabel({ start: item.start, end: item.end ?? (counting ? undefined : item.start) }, now);
  return (
    <div>
      <button type="button" className={s.thinking} aria-expanded={open} aria-controls={id} onClick={() => { setOpen((o) => !o); }}>
        {label}
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <m.p
            id={id}
            className={s.thinkingText}
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={motion.card}
          >
            {item.text}
          </m.p>
        )}
      </AnimatePresence>
    </div>
  );
}
