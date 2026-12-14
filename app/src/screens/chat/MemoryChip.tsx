/**
 * P08: the chat's Memory chip, in Detailed only. "Memory: n used" counts the memories Core put
 * into the newest turn; it opens to them, how full the chat is, what was squeezed earlier and what
 * Core kept from this chat. Core has no per-message field for this: the chip reads `memory.usage`
 * again on `context.meter` (never sent to a phone) and every time it opens. Its parts are read
 * while Detailed is on, so the chip opens on what Core said.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { memoryWords as w } from "../../copy/strings";
import { qk } from "../../query/keys";
import { agoWords } from "../../services/inbox";
import { useShownAt } from "../../services/panel";
import { useChatMemory, useChatMemoryUsed, type ChatMemory } from "../../services/memory";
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
      {percent !== undefined && (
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
            {squeezes.map((c) => <li key={c.id}>{c.ts > 0 ? `${agoWords(c.ts, now)} · ` : ""}{c.summary}</li>)}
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

export function MemoryChip({ sid }: { sid: string | undefined }) {
  const [open, setOpen] = useState(false);
  const used = useChatMemoryUsed(sid);
  // Only what the chip shows on its face is read every turn; the rest when it opens.
  const rest = useChatMemory(sid, open);
  const client = useQueryClient();
  const id = useId();
  const titleId = useId();
  if (!sid) return null;
  return (
    <div className={s.memoryWrap}>
      <button
        type="button"
        className={s.memoryChip}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => {
          if (!open) void client.invalidateQueries({ queryKey: qk.memoryChat(sid) });
          setOpen((o) => !o);
        }}
      >
        {w.chip(used.length)}
      </button>
      {open && (
        <div id={id} role="dialog" aria-labelledby={titleId} className={s.memoryPop} onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}>
          <h2 id={titleId} className={s.memoryTitle}>{w.chatTitle}</h2>
          <Inside used={used} {...rest} />
        </div>
      )}
    </div>
  );
}
