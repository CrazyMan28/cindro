import { measureElement, observeElementRect } from "@tanstack/virtual-core";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { AttachmentCard } from "../../cards/AttachmentCard";
import { DiffCard } from "../../cards/DiffCard";
import { FileOfferCard } from "../../cards/FileOfferCard";
import { NoticeCard } from "../../cards/NoticeCard";
import { cardKind } from "../../cards/registry";
import { cards as cardWords, pages } from "../../copy/strings";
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
  /** Approvals, questions, their ghosts and receipts (S06), each where it came in the chat. */
  cards: readonly ChatCard[];
  /** The bot's face for a card's header (S06). */
  face?: ReactNode;
  /** What you sent that Core hasn't echoed yet (S05: from the outbox). */
  pending: readonly Bubble[];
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
  const { items, offers, cards, pending, streaming } = p;
  const entries = useMemo(() => threadEntries({ items, offers, cards, pending, streaming }), [items, offers, cards, pending, streaming]);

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

  // A new live card (or its ghost) while you read further up: point at it (UI review M9).
  const [pointer, setPointer] = useState<string | undefined>(undefined);
  const liveKeys = p.cards.filter((c) => LIVE.has(c.kind)).map((c) => c.key).join("\n");
  const seenLive = useRef<ReadonlySet<string> | null>(null);
  useEffect(() => {
    const keys = liveKeys ? liveKeys.split("\n") : [];
    const prev = seenLive.current;
    seenLive.current = new Set(keys);
    const fresh = prev ? keys.find((k) => !prev.has(k)) : undefined;
    if (fresh !== undefined && !atEnd.current) setPointer(fresh);
  }, [liveKeys]);
  const pointerAt = pointer === undefined ? -1 : entries.findIndex((e) => e.key === pointer);
  const toPointer = () => {
    if (pointerAt >= 0) v.scrollToIndex(pointerAt, { align: "center" });
    setPointer(undefined);
  };

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight <= NEAR_END;
    if (atEnd.current) setPointer(undefined);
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
        return <CardSlot card={e.card} botName={p.botName} detail={p.detail} face={p.face} />;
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
      {pointerAt >= 0 ? (
        <button type="button" className={s.newCard} onClick={toPointer}>
          {cardWords.newCard}
        </button>
      ) : p.caughtUp.count > 0 && (
        <button type="button" className={s.caught} onClick={jumpToNew}>
          {pages.chat.caughtUp(p.caughtUp.count)}
        </button>
      )}
    </div>
  );
}

/** Cards that wait on you: a new one off screen gets the pointer. */
const LIVE: ReadonlySet<ChatCard["kind"]> = new Set(["approval", "ghost-approval", "question", "ghost-question"]);

/** The live card a transcript card stands for (its id is the approval or question id). */
const liveKey = (item: Item & { type: "card" }): string | undefined => {
  const kind = cardKind(item.cardType);
  return kind === "approval" ? `ap:${item.cardId}` : kind === "question" ? `q:${item.cardId}` : undefined;
};

/**
 * The thread's rows in order. A card sits where it came: after the row that was last when this
 * app first saw it (`afterSeq`), so later messages go after it. A transcript card whose ask is
 * live is drawn as that card, in the transcript's place, once.
 */
function threadEntries(p: Pick<ThreadProps, "items" | "offers" | "cards" | "pending" | "streaming">): Entry[] {
  const byKey = new Map(p.cards.map((c) => [c.key, c]));
  const inPlace = new Set<string>();
  for (const item of p.items) {
    const k = item.type === "card" ? liveKey(item) : undefined;
    if (k !== undefined && byKey.has(k)) inPlace.add(k);
  }
  const timed = p.cards.filter((c) => c.afterSeq !== undefined && !inPlace.has(c.key)).sort((a, b) => (a.afterSeq ?? 0) - (b.afterSeq ?? 0));
  const out: Entry[] = [];
  const drawn = new Set<string>();
  let next = 0;
  const flushBefore = (seq: number) => {
    while (next < timed.length) {
      const c = timed[next];
      if (!c || (c.afterSeq ?? 0) >= seq) return;
      out.push({ kind: "card", key: c.key, card: c });
      next += 1;
    }
  };
  for (const item of p.items) {
    flushBefore(item.seq);
    const k = item.type === "card" ? liveKey(item) : undefined;
    const live = k === undefined ? undefined : byKey.get(k);
    if (k !== undefined && drawn.has(k)) continue;
    if (k !== undefined) drawn.add(k);
    if (live) out.push({ kind: "card", key: live.key, card: live });
    else out.push({ kind: "item", key: item.key, item });
  }
  flushBefore(Infinity);
  for (const offer of p.offers) out.push({ kind: "offer", key: `o${offer.file_id}`, offer });
  for (const card of p.cards) if (card.afterSeq === undefined && !inPlace.has(card.key)) out.push({ kind: "card", key: card.key, card });
  for (const b of p.pending) out.push({ kind: "pending", key: `pending:${b.key}`, bubble: b });
  if (p.streaming) out.push({ kind: "streaming", key: "streaming", text: p.streaming });
  return out;
}

function ItemView({ item, botName, sessionId, working, pending, onReply, detail }: ThreadProps & { item: Item }) {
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
    case "card":
      return <TranscriptCard item={item} botName={botName} detail={detail} />;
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

/** A transcript card with nothing live behind it, through the registry (S06). */
function TranscriptCard({ item, botName, detail }: { item: Item & { type: "card" }; botName: string; detail: string }) {
  switch (cardKind(item.cardType)) {
    case "approval":
      return <p className={s.askedLine}>{cardWords.history.asked(botName)}</p>;
    case "question":
      return <p className={s.askedLine}>{cardWords.history.question(botName)}</p>;
    case "notice":
      return <NoticeCard botName={botName} kind={item.cardType} payload={item.spec} detail={detail === "detailed" ? "detailed" : "simple"} title={item.title} />;
  }
}
