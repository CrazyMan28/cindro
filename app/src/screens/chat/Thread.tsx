import { measureElement, observeElementRect } from "@tanstack/virtual-core";
import { type ReactNode, useEffect, useMemo, useRef } from "react";
import { AttachmentCard } from "../../cards/AttachmentCard";
import { DiffCard } from "../../cards/DiffCard";
import { FileOfferCard } from "../../cards/FileOfferCard";
import { pages } from "../../copy/strings";
import { useVirtualList } from "../../services/virtualList";
import { tokens } from "../../design/tokens";
import type { Bubble } from "../../services/composer";
import type { FileOffer } from "../../store/ingest";
import * as s from "./chat.css";
import { Message, PendingBubble, StreamingBubble } from "./Message";
import { ReplyChips } from "./ReplyChips";
import { ThinkingBlock } from "./ThinkingBlock";
import { type Item, restoreAnchor } from "./thread";

type Entry =
  | { kind: "item"; key: string; item: Item }
  | { kind: "offer"; key: string; offer: FileOffer }
  | { kind: "pending"; key: string; bubble: Bubble }
  | { kind: "streaming"; key: string; text: string };

export interface ThreadProps {
  sessionId: string | undefined;
  botName: string;
  items: readonly Item[];
  /** Which Simple/Detailed level the items are for (the anchor is kept across a switch). */
  detail: string;
  working: boolean;
  /** Stop was pressed: the streaming reply freezes until Core's final. */
  stopping?: boolean;
  streaming: string;
  offers: readonly FileOffer[];
  /** What you sent that Core hasn't echoed yet (S05: from the outbox). */
  pending: readonly Bubble[];
  /** The running turn's start: your rows after it wait for the next turn (thread.ts `heldAfter`). */
  heldAfter?: number | undefined;
  hasOlder: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => void;
  onReply: (text: string) => void;
  onSave: (offer: FileOffer) => void;
  caughtUp: { count: number; firstSeq: number | undefined; dismiss: () => void };
}

/** Within this many pixels of the end counts as "at the bottom" (the thread follows new rows). */
const NEAR_END = tokens.size.threadRow;

const viewHeight = () => (typeof window === "undefined" ? 0 : window.innerHeight);

/** The thread (role="log"): virtualized, follows the bottom when you are there, keeps your place otherwise. */
export function Thread(p: ThreadProps) {
  const entries = useMemo<Entry[]>(() => {
    const out: Entry[] = [];
    for (const item of p.items) out.push({ kind: "item", key: item.key, item });
    for (const offer of p.offers) out.push({ kind: "offer", key: `o${offer.file_id}`, offer });
    for (const b of p.pending) out.push({ kind: "pending", key: `pending:${b.key}`, bubble: b });
    if (p.streaming) out.push({ kind: "streaming", key: "streaming", text: p.streaming });
    return out;
  }, [p.items, p.offers, p.pending, p.streaming]);

  const scroller = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const anchor = useRef<string | undefined>(undefined);
  const v = useVirtualList({
    count: entries.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => tokens.size.threadRow,
    getItemKey: (i) => entries[i]?.key ?? i,
    overscan: 6,
    initialRect: { width: 0, height: viewHeight() },
    // A scroller not laid out yet (or a test DOM) measures 0 high: draw a window's worth meanwhile.
    observeElementRect: (instance, cb) => observeElementRect(instance, (r) => { cb(r.height > 0 ? r : { width: r.width, height: viewHeight() }); }),
    // A row not laid out yet measures 0: keep the estimate until it has a real height.
    measureElement: (el, entry, instance) => {
      const h = measureElement(el, entry, instance);
      return h > 0 ? h : tokens.size.threadRow;
    },
    // Open at the newest message.
    initialOffset: () => Math.max(0, entries.length * tokens.size.threadRow - viewHeight()),
  });

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight <= NEAR_END;
    const first = v.getVirtualItems().find((r) => r.end > el.scrollTop);
    const e = first ? entries[first.index] : undefined;
    if (e?.kind === "item") anchor.current = e.key;
  };

  // New rows at the end: follow them while you are at the bottom.
  const count = entries.length;
  useEffect(() => {
    if (atEnd.current && count > 0) v.scrollToIndex(count - 1, { align: "end" });
  }, [count, v, p.streaming]);

  // The thread got shorter (the composer grew, a chip or Stop appeared): stay at the end if you were there.
  useEffect(() => {
    const el = scroller.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    let last = el.clientHeight;
    const ro = new ResizeObserver(() => {
      const h = el.clientHeight;
      if (h < last && atEnd.current) el.scrollTop = el.scrollHeight;
      last = h;
    });
    ro.observe(el);
    return () => { ro.disconnect(); };
  }, []);

  // Older rows above, or a Simple/Detailed switch: keep the first item you were reading in place.
  const firstKey = p.items[0]?.key;
  useEffect(() => {
    const key = anchor.current;
    if (atEnd.current || key === undefined || p.items.length === 0) return;
    v.scrollToIndex(restoreAnchor(p.items, key), { align: "start" });
  }, [firstKey, p.detail, p.items, v]);

  const jumpToNew = () => {
    const at = p.items.findIndex((i) => p.caughtUp.firstSeq !== undefined && i.seq >= p.caughtUp.firstSeq);
    if (at >= 0) v.scrollToIndex(at, { align: "start" });
    p.caughtUp.dismiss();
  };

  // Your messages Core holds for the next turn say so once, under the last of them, unless a
  // message still on its way after them says it already.
  const held = p.heldAfter;
  const heldNote = held === undefined || p.pending.some((b) => b.status === "queued")
    ? undefined
    : p.items.findLast((i) => i.type === "message" && i.role === "user" && i.seq > held)?.seq;

  const draw = (e: Entry): ReactNode => {
    switch (e.kind) {
      case "offer":
        return <FileOfferCard name={e.offer.name} size={e.offer.size} onSave={() => { p.onSave(e.offer); }} />;
      case "pending":
        return <PendingBubble bubble={e.bubble} />;
      case "streaming":
        return <StreamingBubble text={e.text} botName={p.botName} stopping={p.stopping === true} />;
      case "item":
        return <ItemView item={e.item} {...p} heldNote={heldNote} />;
    }
  };

  return (
    <div className={s.threadWrap}>
      <div ref={scroller} role="log" aria-label={pages.chat.log(p.botName)} className={s.scroller} onScroll={onScroll}>
        {p.hasOlder && (
          <div className={s.more}>
            <button type="button" className={s.moreButton} onClick={p.onLoadOlder} disabled={p.loadingOlder}>
              {p.loadingOlder ? pages.chat.loadingEarlier : pages.chat.loadEarlier}
            </button>
          </div>
        )}
        {entries.length === 0 ? (
          <p className={s.empty}>{pages.chat.empty(p.botName)}</p>
        ) : (
          <div className={s.rows} style={{ height: v.getTotalSize() }}>
            {v.getVirtualItems().map((r) => {
              const e = entries[r.index];
              if (!e) return null;
              return (
                <div key={r.key} data-index={r.index} ref={v.measureElement} className={s.slot} style={{ transform: `translateY(${String(r.start)}px)` }}>
                  {draw(e)}
                </div>
              );
            })}
          </div>
        )}
      </div>
      {p.caughtUp.count > 0 && (
        <button type="button" className={s.caught} onClick={jumpToNew}>
          {pages.chat.caughtUp(p.caughtUp.count)}
        </button>
      )}
    </div>
  );
}

function ItemView({ item, botName, sessionId, working, pending, onReply, heldNote }: ThreadProps & { item: Item; heldNote: number | undefined }) {
  switch (item.type) {
    case "message":
      return (
        <>
          <Message item={item} botName={botName} note={item.seq === heldNote ? pages.chat.bubble.queued : undefined} />
          {item.chips.length > 0 && pending.length === 0 && <ReplyChips chips={item.chips} onPick={onReply} />}
        </>
      );
    case "thinking":
      return <ThinkingBlock item={item} live={working} />;
    case "tool":
      return (
        <div className={s.meta}>
          <span className={s.mono}>{item.name}</span>
          <span className={item.ok === false ? s.bad : s.ok}>
            {item.ok === undefined ? pages.chat.tool.running : item.ok ? pages.chat.tool.ok : pages.chat.tool.failed}
          </span>
        </div>
      );
    case "card":
      return (
        <div className={s.meta}>
          <span>{pages.chat.card}</span>
          <span className={s.mono}>{item.title || item.cardType}</span>
        </div>
      );
    case "attachment":
      return <AttachmentCard sessionId={sessionId} fileId={item.fileId} name={item.name} mime={item.mime} size={item.size} caption={item.caption} />;
    case "diff":
      return <DiffCard path={item.path} added={item.added} removed={item.removed} lines={item.lines} />;
    case "usage":
      return (
        <div className={s.meta}>
          {item.model && <span className={s.mono}>{item.model}</span>}
          <span>{pages.chat.usage(item.input ?? 0, item.output ?? 0)}</span>
        </div>
      );
    case "error":
      return <p role="alert" className={s.error}>{item.message}</p>;
    case "stopped":
      return <p className={s.stopped}>{pages.chat.stopped}</p>;
  }
}
