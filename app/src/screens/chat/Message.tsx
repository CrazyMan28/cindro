import { motion as m } from "motion/react";
import { useState } from "react";
import { pages } from "../../copy/strings";
import { motion, reduced } from "../../design/motion";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { CopyButton } from "../../ui/CopyButton";
import * as s from "./chat.css";
import { bubbleLayoutId, type BubbleStatus } from "../../services/bubbles";
import type { Bubble } from "../../services/composer";
import type { MessageItem } from "./threadModel";

/**
 * One message: the bot's words as reading text, yours in the ink bubble; Copy (always the full
 * text), the cap notice past 12k, and "Stopped here" on a reply cut short by Stop. `note` says
 * where a message of yours is that Core holds for the next turn ("Will send after this step").
 */
export function Message({ item, botName, note }: { item: MessageItem; botName: string; note?: string | undefined }) {
  return (
    <article className={s.msg} data-role={item.role} data-aside={item.aside} data-partial={item.partial} aria-label={item.role === "user" ? pages.chat.you : botName}>
      <div className={s.bubble}>{item.text}</div>
      {item.truncated && <p className={s.cut}>{pages.chat.cut}</p>}
      <div className={s.msgFoot}>
        {note && <span className={s.note}>{note}</span>}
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
    <article className={s.msg} data-role="assistant" aria-label={botName} aria-busy="true" data-stopping={stopping}>
      <div className={`${s.bubble} ${s.streaming}`} data-stopping={stopping}>
        {text.slice(0, from)}
        <span key={from} className={s.fresh}>{text.slice(from)}</span>
      </div>
      {stopping && <div className={s.msgFoot}><span className={s.stoppedHere}>{pages.chat.stopping}</span></div>}
    </article>
  );
}

/**
 * Your message on its way (S05): where it is under the bubble until Core echoes it, and its
 * pictures. Only a reply chip's bubble shares a layout id with the chip, so it morphs from it;
 * under reduced motion every bubble just fades in (S04).
 */
export function PendingBubble({ bubble }: { bubble: Bubble }) {
  const t = pages.chat.bubble;
  const note = NOTE[bubble.status](bubble.why ?? "");
  const bad = bubble.status === "failed" || bubble.status === "stopped";
  const calm = useReducedMotion();
  // It rises from the composer; a reply chip's bubble morphs from its chip instead.
  const rise = bubble.fromChip && !calm ? {} : { initial: calm ? { opacity: 0 } : { opacity: 0, y: 12 }, animate: { opacity: 1, y: 0 }, transition: reduced(motion.card, calm) };
  const morph = calm ? {} : { layoutId: bubbleLayoutId(bubble) };
  return (
    <m.article className={s.msg} data-role="user" data-status={bubble.status} aria-label={pages.chat.you} aria-busy={!bad && bubble.status !== "sent"} {...rise}>
      <m.div {...morph} className={s.bubble} data-pending={bubble.status}>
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
