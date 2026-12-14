import { measureElement, observeElementRect } from "@tanstack/virtual-core";
import { type ReactNode, useEffect, useMemo, useRef } from "react";
import { AttachmentCard } from "../../cards/AttachmentCard";
import { DiffCard } from "../../cards/DiffCard";
import { FileOfferCard } from "../../cards/FileOfferCard";
import { JobCard } from "../../cards/JobCard";
import { pages } from "../../copy/strings";
import { useVirtualList } from "../../services/virtualList";
import { tokens } from "../../design/tokens";
import type { ChatCard } from "../../services/approvals";
import type { Bubble } from "../../services/composer";
import type { FileOffer } from "../../store/ingest";
import * as s from "./chat.css";
import { Message, PendingBubble, StreamingBubble } from "./Message";
import { CardSlot } from "./CardSlot";
import { ReplyChips } from "./ReplyChips";
import { ThinkingBlock } from "./ThinkingBlock";
import { type Item, restoreAnchor } from "./thread";

type Entry =
  | { kind: "item"; key: string; item: Item }
  | { kind: "offer"; key: string; offer: FileOffer }
  | { kind: "card"; key: string; card: ChatCard }
  | { kind: "pending"; key: string; bubble: Bubble }
  | { kind: "streaming"; key: string; text: string };

export interface ThreadProps {
  sessionId: string | undefined;
  botName: string;
  items: readonly Item[];
  /** Which Simple/Detailed level the items are for (the anchor is kept across a switch). */
  detail: string;
  working: boolean;
  streaming: string;
  offers: readonly FileOffer[];
  /** Each job card's Core job, by its row key (S07 `bindJobs`). */
  jobIds: ReadonlyMap<string, string>;
  /** Approvals, questions, their ghosts and receipts (S06), after the rows. */
  cards: readonly ChatCard[];
  /** What you sent that Core hasn't echoed yet (S05: from the outbox). */
  pending: readonly Bubble[];
  hasOlder: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => void;
  onReply: (text: string) => void;
  onSave: (offer: FileOffer) => void;
  caughtUp: { count: number; firstSeq: number | undefined; dismiss: () => void };
  /** Scroll to this item and focus it (the status line's tap on a task, S07); `n` repeats it. */
  jumpTo?: { key: string; n: number } | undefined;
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
    for (const card of p.cards) out.push({ kind: "card", key: card.key, card });
    for (const b of p.pending) out.push({ kind: "pending", key: `pending:${b.key}`, bubble: b });
    if (p.streaming) out.push({ kind: "streaming", key: "streaming", text: p.streaming });
    return out;
  }, [p.items, p.offers, p.cards, p.pending, p.streaming]);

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

  // Older rows above, or a Simple/Detailed switch: keep the first item you were reading in place.
  const firstKey = p.items[0]?.key;
  useEffect(() => {
    const key = anchor.current;
    if (atEnd.current || key === undefined || p.items.length === 0) return;
    v.scrollToIndex(restoreAnchor(p.items, key), { align: "start" });
  }, [firstKey, p.detail, p.items, v]);

  // The status line's tap: bring the task's card into view and give it focus, once per tap.
  const jump = p.jumpTo;
  const jumped = useRef(0);
  useEffect(() => {
    if (!jump || jump.n === jumped.current) return;
    jumped.current = jump.n;
    const at = entries.findIndex((e) => e.key === jump.key);
    if (at < 0) return;
    v.scrollToIndex(at, { align: "center" });
    const focus = () => {
      const el = scroller.current?.querySelector<HTMLElement>(`[data-item-key="${jump.key}"]`);
      el?.focus();
      return el !== null && el !== undefined;
    };
    if (focus()) return;
    const raf = requestAnimationFrame(() => { focus(); });
    return () => { cancelAnimationFrame(raf); };
  }, [jump, entries, v]);

  const jumpToNew = () => {
    const at = p.items.findIndex((i) => p.caughtUp.firstSeq !== undefined && i.seq >= p.caughtUp.firstSeq);
    if (at >= 0) v.scrollToIndex(at, { align: "start" });
    p.caughtUp.dismiss();
  };

  const draw = (e: Entry): ReactNode => {
    switch (e.kind) {
      case "offer":
        return <FileOfferCard name={e.offer.name} size={e.offer.size} onSave={() => { p.onSave(e.offer); }} />;
      case "card":
        return <CardSlot card={e.card} botName={p.botName} detail={p.detail} sid={p.sessionId} />;
      case "pending":
        return <PendingBubble bubble={e.bubble} />;
      case "streaming":
        return <StreamingBubble text={e.text} botName={p.botName} />;
      case "item":
        return <ItemView item={e.item} {...p} />;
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

function ItemView({ item, botName, sessionId, working, pending, onReply, jobIds, detail }: ThreadProps & { item: Item }) {
  switch (item.type) {
    case "message":
      return (
        <>
          <Message item={item} botName={botName} />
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
    case "job":
      return <JobCard item={item} jobId={jobIds.get(item.key)} detail={detail} sid={sessionId} />;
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
