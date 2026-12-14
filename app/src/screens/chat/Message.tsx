import { motion as m } from "motion/react";
import { pages } from "../../copy/strings";
import { CopyButton } from "../../ui/CopyButton";
import * as s from "./chat.css";
import type { Bubble } from "../../services/composer";
import { usedSkillWords, type MessageItem } from "./thread";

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

/**
 * Your message on its way (S05): the outbox's state under the bubble until Core echoes it. A
 * reply chip morphs into it (shared layoutId).
 */
export function PendingBubble({ bubble }: { bubble: Bubble }) {
  const t = pages.chat.bubble;
  const note = bubble.status === "failed" ? t.failed(bubble.why ?? "") : bubble.status === "waiting" ? t.waiting : bubble.status === "queued" ? t.queued : t.sending;
  return (
    <article className={s.msg} data-role="user" data-status={bubble.status} aria-label={pages.chat.you} aria-busy={bubble.status !== "failed"}>
      <m.div layoutId={`reply:${bubble.text}`} className={s.bubble} data-pending={bubble.status}>{usedSkillWords(bubble.text) ?? bubble.text}</m.div>
      <div className={s.msgFoot}>
        <span className={bubble.status === "failed" ? s.noteBad : s.note} role={bubble.status === "failed" ? "alert" : undefined}>{note}</span>
        {bubble.status === "failed" && (
          <>
            <button type="button" className={s.linkButton} onClick={bubble.retry}>{t.retry}</button>
            <button type="button" className={s.linkButton} onClick={bubble.remove}>{t.delete}</button>
          </>
        )}
      </div>
    </article>
  );
}
