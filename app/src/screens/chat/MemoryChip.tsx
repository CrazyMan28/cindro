/**
 * P08: the chat's Memory chip, in Detailed only. "Memory: n used" counts the memories Core put
 * into the newest turn; it opens to them, how full the chat is, what was squeezed earlier and what
 * Core kept from this chat. Core has no per-message field for this: the chip reads `memory.usage`
 * again on `context.meter` (never sent to a phone) and every time it opens. Its parts are read
 * once it opens. It grows from the chip, takes the focus, and Esc or a press outside closes it;
 * on a phone it is a sheet from the bottom and the chip is a mark and a count.
 */
import { useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion as mo } from "motion/react";
import { type RefObject, useCallback, useEffect, useId, useRef, useState } from "react";
import { memoryWords as w } from "../../copy/strings";
import { growFrom as GROW, motion } from "../../design/motion";
import { qk } from "../../query/keys";
import { agoPhrase, useChatMemory, useChatMemoryUsed, type ChatMemory } from "../../services/memory";
import { useShownAt } from "../../services/panel";
import { useDialog } from "../../shell/dialog";
import { useWindowWidth } from "../../shell/hooks";
import { LayerPortal } from "../../shell/LayerPortal";
import { sizeClass } from "../../shell/layout";
import * as sh from "../../shell/shell.css";
import * as s from "./chat.css";

function Inside({ used, percent, squeezes, episodes }: ChatMemory) {
  const now = useShownAt();
  return (
    <>
      <div className={s.memoryPart}>
        <h3 className={s.memoryHead}>{w.usedNow}</h3>
        {used.length === 0 ? <p className={s.memoryNone}>{w.usedNone}</p> : (
          <ul className={s.memoryList} aria-label={w.usedNow}>
            {used.map((u, i) => <li key={`${u.id}-${String(i)}`}>{u.text}</li>)}
          </ul>
        )}
      </div>
      {percent !== undefined && (percent > 0 || squeezes.length > 0) && (
        <div className={s.memoryPart}>
          <p className={s.memoryNone}>{w.full(percent)}</p>
          <div className={s.meter} aria-hidden="true">
            <div className={s.meterFill} style={{ transform: `scaleX(${String(Math.min(100, Math.max(0, percent)) / 100)})` }} />
          </div>
        </div>
      )}
      {squeezes.length > 0 && (
        <div className={s.memoryPart}>
          <h3 className={s.memoryHead}>{w.squeezed}</h3>
          <ul className={s.memoryList} aria-label={w.squeezed}>
            {squeezes.map((c) => <li key={c.id}>{c.ts > 0 ? `${agoPhrase(c.ts, now)} · ` : ""}{c.summary}</li>)}
          </ul>
        </div>
      )}
      <div className={s.memoryPart}>
        <h3 className={s.memoryHead}>{w.fromChat}</h3>
        {episodes.length === 0 ? <p className={s.memoryNone}>{w.fromChatNone}</p> : (
          <ul className={s.memoryList} aria-label={w.fromChat}>
            {episodes.map((e) => <li key={e.id}>{e.title}</li>)}
          </ul>
        )}
      </div>
    </>
  );
}

interface PopProps {
  sid: string;
  used: ChatMemory["used"];
  id: string;
  compact: boolean;
  from: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
}

function Pop({ sid, used, id, compact, from, onClose }: PopProps) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  // What the chip doesn't show on its face is read only now it's open.
  const rest = useChatMemory(sid, true);
  const onKeyDown = useDialog({ ref, from, onClose, initial: () => ref.current });
  // A press anywhere else closes it (the chip itself toggles).
  useEffect(() => {
    const down = (e: PointerEvent) => {
      const at = e.target;
      if (!(at instanceof Node) || ref.current?.contains(at) || from.current?.contains(at)) return;
      onClose();
    };
    document.addEventListener("pointerdown", down);
    return () => { document.removeEventListener("pointerdown", down); };
  }, [from, onClose]);
  const body = (
    <mo.div
      ref={ref}
      id={id}
      role="dialog"
      aria-labelledby={titleId}
      {...(compact ? { "aria-modal": true } : {})}
      tabIndex={-1}
      className={compact ? `${sh.sheetBottom} ${s.memorySheet}` : s.memoryPop}
      initial={GROW}
      animate={{ opacity: 1, scale: 1 }}
      exit={GROW}
      transition={motion.card}
      onKeyDown={onKeyDown}
    >
      <h2 id={titleId} className={s.memoryTitle}>{w.chatTitle}</h2>
      <Inside used={used} {...rest} />
    </mo.div>
  );
  if (!compact) return body;
  return (
    <>
      <mo.div className={sh.scrim} onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={motion.card} />
      {body}
    </>
  );
}

function Mark() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="8" />
      <path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" />
    </svg>
  );
}

export function MemoryChip({ sid }: { sid: string | undefined }) {
  const [open, setOpen] = useState(false);
  const used = useChatMemoryUsed(sid);
  const client = useQueryClient();
  const compact = sizeClass(useWindowWidth()) === "compact";
  const chip = useRef<HTMLButtonElement>(null);
  const id = useId();
  const close = useCallback(() => { setOpen(false); }, []);
  if (!sid) return null;
  const pop = <AnimatePresence>{open && <Pop key="pop" sid={sid} used={used} id={id} compact={compact} from={chip} onClose={close} />}</AnimatePresence>;
  return (
    <div className={s.memoryWrap}>
      <button
        ref={chip}
        type="button"
        className={s.memoryChip}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        {...(compact ? { "aria-label": w.chip(used.length) } : {})}
        onClick={() => {
          if (!open) void client.invalidateQueries({ queryKey: qk.memoryChat(sid) });
          setOpen((o) => !o);
        }}
      >
        {compact ? (
          <>
            <Mark />
            {used.length > 0 && <span>{String(used.length)}</span>}
          </>
        ) : w.chip(used.length)}
      </button>
      {compact ? <LayerPortal>{pop}</LayerPortal> : pop}
    </div>
  );
}
