import { motion as m } from "motion/react";
import { pages } from "../../copy/strings";
import { CopyButton } from "../../ui/CopyButton";
import * as s from "./chat.css";
import type { MessageItem } from "./thread";

/** One message: the bubble, Copy (always the full text) and the cap notice past 12k. */
export function Message({ item, botName }: { item: MessageItem; botName: string }) {
  return (
    <article className={s.msg} data-role={item.role} data-aside={item.aside} aria-label={item.role === "user" ? pages.chat.you : botName}>
      <div className={s.bubble}>{item.text}</div>
      {item.truncated && <p className={s.cut}>{pages.chat.cut}</p>}
      <div className={s.msgFoot}>
        <CopyButton text={item.full} />
      </div>
    </article>
  );
}

/** The reply as Core streams it (message_delta), before the final message lands. */
export function StreamingBubble({ text, botName }: { text: string; botName: string }) {
  return (
    <article className={s.msg} data-role="assistant" aria-label={botName} aria-busy="true">
      <div className={`${s.bubble} ${s.streaming}`}>{text}</div>
    </article>
  );
}

/** A reply chip on its way: it morphs from the chip into the user's bubble (shared layoutId). */
export function PendingBubble({ text }: { text: string }) {
  return (
    <article className={s.msg} data-role="user" aria-label={pages.chat.you} aria-busy="true">
      <m.div layoutId={`reply:${text}`} className={s.bubble}>{text}</m.div>
    </article>
  );
}
