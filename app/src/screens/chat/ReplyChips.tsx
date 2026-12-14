import { motion as m } from "motion/react";
import { pages } from "../../copy/strings";
import * as s from "./chat.css";

/** Up to 4 suggested replies; a tapped one morphs into your bubble and is sent. */
export function ReplyChips({ chips, onPick }: { chips: readonly string[]; onPick: (text: string) => void }) {
  return (
    <div role="group" aria-label={pages.chat.replies} className={s.chips}>
      {chips.map((c) => (
        <m.button key={c} layoutId={`reply:${c}`} type="button" className={s.chip} onClick={() => { onPick(c); }}>
          {c}
        </m.button>
      ))}
    </div>
  );
}
