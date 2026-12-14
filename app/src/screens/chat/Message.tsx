import { motion as m } from "motion/react";
import { motion, reduced } from "../../design/motion";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { pages } from "../../copy/strings";
import { CopyButton } from "../../ui/CopyButton";
import * as s from "./chat.css";
import { bubbleLayoutId, type BubbleStatus } from "../../services/bubbles";
import type { Bubble } from "../../services/composer";
import type { MessageItem } from "./thread";

/**
 * One message: the bubble, Copy (always the full text) and the cap notice past 12k. `note` says
 * where a message of yours is that Core holds for the next turn ("Will send after this step").
 */
export function Message({ item, botName, note }: { item: MessageItem; botName: string; note?: string | undefined }) {
  return (
    <article className={s.msg} data-role={item.role} data-aside={item.aside} aria-label={item.role === "user" ? pages.chat.you : botName}>
      <div className={s.bubble}>{item.text}</div>
      {item.truncated && <p className={s.cut}>{pages.chat.cut}</p>}
      <div className={s.msgFoot}>
        {note && <span className={s.note}>{note}</span>}
        <CopyButton text={item.full} />
      </div>
    </article>
  );
}

/** The reply as Core streams it (message_delta), before the final message lands; frozen (no caret) once Stop was pressed. */
export function StreamingBubble({ text, botName, stopping = false }: { text: string; botName: string; stopping?: boolean }) {
  return (
    <article className={s.msg} data-role="assistant" aria-label={botName} aria-busy="true" data-stopping={stopping}>
      <div className={stopping ? s.bubble : `${s.bubble} ${s.streaming}`}>{text}</div>
    </article>
  );
}

/**
 * Your message on its way (S05): where it is under the bubble until Core echoes it, and its
 * pictures. Only a reply chip's bubble shares a layout id with the chip, so it morphs from it.
 */
export function PendingBubble({ bubble }: { bubble: Bubble }) {
  const t = pages.chat.bubble;
  const note = NOTE[bubble.status](bubble.why ?? "");
  const bad = bubble.status === "failed" || bubble.status === "stopped";
  const calm = useReducedMotion();
  // It rises from the composer; a reply chip's bubble morphs from its chip instead.
  const rise = bubble.fromChip ? {} : { initial: calm ? { opacity: 0 } : { opacity: 0, y: 12 }, animate: { opacity: 1, y: 0 }, transition: reduced(motion.card, calm) };
  return (
    <m.article className={s.msg} data-role="user" data-status={bubble.status} aria-label={pages.chat.you} aria-busy={!bad && bubble.status !== "sent"} {...rise}>
      <m.div layoutId={bubbleLayoutId(bubble)} className={s.bubble} data-pending={bubble.status}>
        {bubble.images.length > 0 && (
          <span className={s.bubbleImages}>
            {bubble.images.map((img, i) => (
              <img key={`${String(i)}:${img.name}`} className={s.bubbleImage} src={`data:${img.mime};base64,${img.b64}`} alt={img.name || t.image} />
            ))}
          </span>
        )}
        {bubble.text}
      </m.div>
      <div className={s.msgFoot}>
        {(bubble.note || bad) && (
          <span className={bad ? s.noteBad : s.note} role={bad ? "alert" : undefined}>
            {bubble.status === "sent" && <Check />}
            {note}
          </span>
        )}
        {bad && (
          <>
            <button type="button" className={s.retryButton} onClick={bubble.retry}>{t.retry}</button>
            <button type="button" className={s.linkButton} onClick={bubble.remove}>{t.delete}</button>
          </>
        )}
        {bubble.status === "sent" && <button type="button" className={s.linkButton} onClick={bubble.remove}>{t.hide}</button>}
      </div>
    </m.article>
  );
}

const NOTE: Readonly<Record<BubbleStatus, (why: string) => string>> = {
  sending: () => pages.chat.bubble.sending,
  sent: () => pages.chat.bubble.sent,
  queued: () => pages.chat.bubble.queued,
  waiting: () => pages.chat.bubble.waiting,
  failed: (why) => pages.chat.bubble.failed(why),
  stopped: () => pages.chat.bubble.stopped,
};

function Check() {
  return (
    <svg className={s.noteIcon} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </svg>
  );
}
