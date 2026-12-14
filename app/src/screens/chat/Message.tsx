import { motion as m } from "motion/react";
import { useState } from "react";
import { pages } from "../../copy/strings";
import { motion } from "../../design/motion";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { CopyButton } from "../../ui/CopyButton";
import * as s from "./chat.css";
import type { MessageItem } from "./threadModel";

/**
 * One message: the bot's words as reading text, yours in the ink bubble; Copy (always the full
 * text), the cap notice past 12k, and "Stopped here" on a reply cut short by Stop.
 */
export function Message({ item, botName }: { item: MessageItem; botName: string }) {
  return (
    <article className={s.msg} data-role={item.role} data-aside={item.aside} data-partial={item.partial} aria-label={item.role === "user" ? pages.chat.you : botName}>
      <div className={s.bubble}>{item.text}</div>
      {item.truncated && <p className={s.cut}>{pages.chat.cut}</p>}
      <div className={s.msgFoot}>
        <CopyButton text={item.full} className={s.copy} />
        {item.partial && <span className={s.stoppedHere}>{pages.chat.stoppedHere}</span>}
      </div>
    </article>
  );
}

/** Where the words that arrived since the last render start: the last word boundary before them. */
function chunkStart(before: string, now: string): number {
  if (!now.startsWith(before)) return 0;
  const cut = Math.max(before.lastIndexOf(" "), before.lastIndexOf("\n")) + 1;
  return before.endsWith(" ") || before.endsWith("\n") ? before.length : cut;
}

/**
 * The reply as Core streams it, before the final message lands. The newest words fade in as a
 * chunk (MOTION §3.9); Stopping freezes it at once, the caret gone.
 */
export function StreamingBubble({ text, botName, stopping }: { text: string; botName: string; stopping: boolean }) {
  const [seen, setSeen] = useState({ text, from: 0 });
  if (seen.text !== text) setSeen({ text, from: chunkStart(seen.text, text) });
  const from = seen.text === text ? seen.from : chunkStart(seen.text, text);
  return (
    <article className={s.msg} data-role="assistant" aria-label={botName} aria-busy="true">
      <div className={`${s.bubble} ${s.streaming}`} data-stopping={stopping}>
        {text.slice(0, from)}
        <span key={from} className={s.fresh}>{text.slice(from)}</span>
      </div>
      {stopping && <div className={s.msgFoot}><span className={s.stoppedHere}>{pages.chat.stopping}</span></div>}
    </article>
  );
}

/**
 * Your message on its way (a tapped reply chip): it morphs from the chip into the bubble (shared
 * layoutId), dimmed with "Sending…" until Core echoes it. Under reduced motion it fades in.
 */
export function PendingBubble({ text }: { text: string }) {
  const reduced = useReducedMotion();
  return (
    <article className={`${s.msg} ${s.waiting}`} data-role="user" aria-label={pages.chat.you} aria-busy="true">
      {reduced ? (
        <m.div className={s.bubble} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={motion.fade}>{text}</m.div>
      ) : (
        <m.div layoutId={`reply:${text}`} className={s.bubble}>{text}</m.div>
      )}
      <div className={s.msgFoot}>{pages.chat.sending}</div>
    </article>
  );
}
