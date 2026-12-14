import { measureElement, observeElementRect } from "@tanstack/virtual-core";
import { ArrowDown } from "lucide-react";
import { AnimatePresence, motion as m } from "motion/react";
import { type ReactNode, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AttachmentCard } from "../../cards/AttachmentCard";
import { DiffCard } from "../../cards/DiffCard";
import { FileOfferCard } from "../../cards/FileOfferCard";
import { JobCard } from "../../cards/JobCard";
import { NoticeCard } from "../../cards/NoticeCard";
import { cardKind } from "../../cards/registry";
import { cards as cardWords, pages, ui } from "../../copy/strings";
import { motion } from "../../design/motion";
import { SETUP_CARD_TYPES } from "../../services/onboarding";
import { SetupCardSlot } from "./SetupCardSlot";
import { tokens } from "../../design/tokens";
import type { ChatCard } from "../../services/approvals";
import type { Bubble } from "../../services/composer";
import { useAttachmentImage } from "../../services/chat";
import { useVirtualList } from "../../services/virtualList";
import type { FileOffer } from "../../store/ingest";
import { Button } from "../../ui/Button";
import { CopyButton } from "../../ui/CopyButton";
import { EmptyState } from "../../ui/EmptyState";
import { ErrorState } from "../../ui/ErrorState";
import { Skeleton } from "../../ui/Skeleton";
import { CardSlot } from "./CardSlot";
import * as s from "./chat.css";
import { Message, PendingBubble, StreamingBubble } from "./Message";
import { ReplyChips } from "./ReplyChips";
import { ThinkingBlock } from "./ThinkingBlock";
import { type AttachmentItem, type Item, restoreAnchor, type ToolItem } from "./thread";

type Entry =
  | { kind: "more"; key: string }
  | { kind: "item"; key: string; item: Item; retry: string | undefined }
  | { kind: "offer"; key: string; offer: FileOffer }
  | { kind: "card"; key: string; card: ChatCard }
  | { kind: "pending"; key: string; bubble: Bubble }
  | { kind: "streaming"; key: string; text: string }
  | { kind: "stopping"; key: string };

export interface ThreadProps {
  sessionId: string | undefined;
  botName: string;
  items: readonly Item[];
  /** Which Simple/Detailed level the items are for (the anchor is kept across a switch). */
  detail: string;
  /** The first page is in (until then the thread shows outlines, never "empty"). */
  loaded: boolean;
  /** Not connected: with no page on hand, the thread says it can't load, not that it's empty. */
  offline: boolean;
  working: boolean;
  /** Stop was pressed (or Core took it): the turn freezes until its final lands. */
  stopping: boolean;
  streaming: string;
  offers: readonly FileOffer[];
  /** Each job card's Core job, by its row key (S07 `bindJobs`). */
  jobIds: ReadonlyMap<string, string>;
  /** Approvals, questions, their ghosts and receipts (S06), each where it came in the chat. */
  cards: readonly ChatCard[];
  /** The bot's face for a card's header (S06). */
  face?: ReactNode;
  /** What you sent that Core hasn't echoed yet (S05: from the outbox). */
  pending: readonly Bubble[];
  /** The running turn's start: your rows after it wait for the next turn (thread.ts `heldAfter`). */
  heldAfter?: number | undefined;
  hasOlder: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => void;
  onReply: (text: string) => void;
  onSave: (offer: FileOffer) => void;
  /** Reconnect now (the offline note). */
  onReconnect: () => void;
  /** Read the first page again (the slow-loading note). */
  onReload: () => void;
  /** The empty thread's way on: ask Cindro (S05's composer takes over). */
  onAsk: () => void;
  caughtUp: { count: number; firstSeq: number | undefined; dismiss: () => void };
  /** Scroll to this item and focus it (the status line's tap on a task, S07); `n` repeats it. */
  jumpTo?: { key: string; n: number } | undefined;
}

/** Within this many pixels of the end counts as "at the bottom" (the thread follows new rows). */
const NEAR_END = tokens.size.threadRow;
/** Outline bubbles while the first page loads. */
const GHOSTS = 4;

const viewHeight = () => (typeof window === "undefined" ? 0 : window.innerHeight);

const isLive = (e: Entry, liveFrom: number): boolean => {
  switch (e.kind) {
    case "item":
      // Your own words come from the chip or composer, which move them in already; a reply cut by
      // Stop replaces the streaming bubble in place.
      return e.item.seq > liveFrom && !(e.item.type === "message" && (e.item.role === "user" || e.item.partial));
    case "pending":
    case "more":
      return false;
    default:
      return true;
  }
};

/**
 * The thread (role="log"): virtualized, follows the bottom when you are there and keeps your
 * place otherwise. A prepended page or a Simple/Detailed switch keeps the row you were reading
 * where it was, to the pixel; a live row while you read further up moves nothing.
 */
export function Thread(p: ThreadProps) {
  const { hasOlder, items, offers, cards, pending, streaming, stopping } = p;
  const entries = useMemo(
    () => threadEntries({ hasOlder, items, offers, cards, pending, streaming, stopping }),
    [hasOlder, items, offers, cards, pending, streaming, stopping],
  );
  const indexOf = useMemo(() => new Map(entries.map((e, i) => [e.key, i])), [entries]);

  const scroller = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  /** The row at the top of the view and how far into it you are. */
  const anchor = useRef<{ key: string; offset: number } | undefined>(undefined);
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

  /** Reads the anchor from where the view is now (not from the rows drawn before this scroll). */
  const capture = () => {
    const el = scroller.current;
    if (!el) return;
    const top = el.scrollTop;
    const first = v.getVirtualItemForOffset(top);
    if (!first) return;
    for (let i = first.index; i < entries.length; i++) {
      const e = entries[i];
      const at = v.measurementsCache[i];
      // The first row whose words are still in view (a row's slot ends in its bottom gap).
      if (e?.kind === "item" && at && at.end - tokens.space.s5 > top) {
        anchor.current = { key: e.key, offset: top - at.start };
        return;
      }
    }
  };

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
    capture();
  };

  // A row grew or arrived at the end (a reply streaming, a bubble swapped for its echo, a block
  // opened): follow it while you are at the bottom.
  const count = entries.length;
  const total = v.getTotalSize();
  useLayoutEffect(() => {
    if (atEnd.current && count > 0) v.scrollToIndex(count - 1, { align: "end" });
  }, [count, total, v, p.streaming]);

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

  // Only a prepended page, Load earlier going away or a Simple/Detailed switch moves rows above
  // you: then put the row you were reading back where it was. Any other change (a live row)
  // leaves the view alone.
  const shape = `${p.items[0]?.key ?? ""}|${String(p.hasOlder)}|${p.detail}`;
  const lastShape = useRef(shape);
  useLayoutEffect(() => {
    if (lastShape.current === shape) return;
    lastShape.current = shape;
    const a = anchor.current;
    if (atEnd.current || a === undefined || p.items.length === 0) return;
    const item = p.items[restoreAnchor(p.items, a.key)];
    const at = item ? indexOf.get(item.key) : undefined;
    if (at === undefined) return;
    // To the row first (the virtualizer settles it as the rows around it are measured), then
    // the part of it you had already read.
    const offset = item?.key === a.key ? a.offset : 0;
    v.scrollToIndex(at, { align: "start", onSettled: () => { if (offset !== 0) v.scrollBy(offset); } });
  }, [shape, p.items, indexOf, v]);

  // Rows that arrive live rise in once (MOTION §3.9); a history page, or a row the virtualizer
  // draws again after a scroll, just shows.
  const [liveFrom, setLiveFrom] = useState<number | undefined>(undefined);
  if (liveFrom === undefined && p.loaded) setLiveFrom(p.items.reduce((n, i) => Math.max(n, i.seq), -1));
  const [drawn] = useState(() => new Set<string>());
  const shown = v.getVirtualItems();
  useLayoutEffect(() => {
    for (const r of shown) {
      const e = entries[r.index];
      if (e) drawn.add(e.key);
    }
  });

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
    const at = entries.findIndex((e) => e.kind === "item" && p.caughtUp.firstSeq !== undefined && e.item.seq >= p.caughtUp.firstSeq);
    if (at >= 0) v.scrollToIndex(at, { align: "start" });
    p.caughtUp.dismiss();
  };

  // Your messages Core holds for the next turn say so once, under the last of them, unless a
  // message still on its way after them says it already.
  const held = p.heldAfter;
  const heldNote = held === undefined || p.pending.some((b) => b.status === "queued")
    ? undefined
    : p.items.findLast((i) => i.type === "message" && i.role === "user" && i.seq > held)?.seq;

  const loadOlder = () => {
    capture();
    p.onLoadOlder();
  };

  const draw = (e: Entry): ReactNode => {
    switch (e.kind) {
      case "more":
        return (
          <div className={s.more}>
            <button type="button" className={s.moreButton} onClick={loadOlder} disabled={p.loadingOlder}>
              {p.loadingOlder ? pages.chat.loadingEarlier : pages.chat.loadEarlier}
            </button>
          </div>
        );
      case "offer":
        return <FileOfferCard name={e.offer.name} size={e.offer.size} onSave={() => { p.onSave(e.offer); }} />;
      case "card":
        return <CardSlot card={e.card} botName={p.botName} detail={p.detail} face={p.face} sid={p.sessionId} />;
      case "pending":
        return <PendingBubble bubble={e.bubble} />;
      case "streaming":
        return <StreamingBubble text={e.text} botName={p.botName} stopping={p.stopping} />;
      case "stopping":
        return <p className={s.stopped} role="status">{pages.chat.stopping}</p>;
      case "item":
        return <ItemView item={e.item} retry={e.retry} {...p} heldNote={heldNote} />;
    }
  };

  // Cards sit among the chat's rows (S06), so until the first page is in they wait with it.
  const hasItems = entries.some((e) => e.kind !== "more" && e.kind !== "card");
  const hasRows = entries.some((e) => e.kind !== "more");
  let body: ReactNode;
  if (!hasItems && !p.loaded && p.offline) {
    body = (
      <div className={s.state}>
        <ErrorState what={pages.chat.offline.title} why={pages.chat.offline.body} action={{ label: ui.retry, onClick: p.onReconnect }} />
      </div>
    );
  } else if (!hasItems && !p.loaded) {
    body = (
      <div className={s.ghosts}>
        <Skeleton loading lines={GHOSTS} onRetry={p.onReload}>
          {null}
        </Skeleton>
      </div>
    );
  } else if (!hasRows) {
    body = (
      <div className={s.state}>
        <EmptyState title={pages.chat.empty.title} body={pages.chat.empty.body(p.botName)} action={{ label: pages.actions.ask, onClick: p.onAsk }} />
      </div>
    );
  } else {
    body = (
      <div className={s.rows} style={{ height: total }}>
        {shown.map((r) => {
          const e = entries[r.index];
          if (!e) return null;
          const fresh = liveFrom !== undefined && isLive(e, liveFrom) && !drawn.has(e.key);
          return (
            <div key={r.key} data-index={r.index} ref={v.measureElement} className={s.slot} style={{ transform: `translateY(${String(r.start)}px)` }}>
              <m.div initial={fresh ? { opacity: 0, y: tokens.motion.nudge * 4 } : false} animate={{ opacity: 1, y: 0 }} transition={motion.card}>
                {draw(e)}
              </m.div>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className={s.threadWrap}>
      {/* Focusable, so the keyboard can scroll the thread (arrows, PgUp/PgDn). */}
      <div ref={scroller} role="log" tabIndex={0} aria-label={pages.chat.log(p.botName)} className={s.scroller} onScroll={onScroll}>
        {body}
        <div className={s.endSpace} aria-hidden="true" />
      </div>
      <AnimatePresence>
        {pointerAt >= 0 ? (
          <m.button
            key="new-card"
            type="button"
            className={s.newCard}
            initial={{ opacity: 0, y: tokens.motion.nudge * 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: tokens.motion.nudge * 4 }}
            transition={motion.card}
            onClick={toPointer}
          >
            {cardWords.newCard}
          </m.button>
        ) : p.caughtUp.count > 0 && (
          <m.button
            key="caught"
            type="button"
            className={s.caught}
            initial={{ opacity: 0, y: tokens.motion.nudge * 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: tokens.motion.nudge * 4 }}
            transition={motion.card}
            onClick={jumpToNew}
          >
            <ArrowDown size={tokens.size.glyph} aria-hidden="true" />
            {pages.chat.caughtUp(p.caughtUp.count)}
          </m.button>
        )}
      </AnimatePresence>
    </div>
  );
}

function ItemView({ item, retry, botName, sessionId, working, streaming, pending, onReply, onAsk, heldNote, detail, jobIds }: ThreadProps & { item: Item; retry: string | undefined; heldNote: number | undefined }) {
  switch (item.type) {
    case "message":
      return (
        <>
          <Message item={item} botName={botName} note={item.seq === heldNote ? pages.chat.bubble.queued : undefined} />
          {item.chips.length > 0 && <ReplyChips chips={item.chips} shown={pending.length === 0} onPick={onReply} />}
        </>
      );
    case "thinking":
      return <ThinkingBlock item={item} live={working && streaming === ""} />;
    case "tool":
      return <ToolRow item={item} />;
    case "job":
      return <JobCard item={item} jobId={jobIds.get(item.key)} detail={detail} sid={sessionId} />;
    case "card":
      // Setup cards resolve through the live onboarding state (SetupCardSlot), not the pure
      // registry: they need Core's current card, its revision and the user's actions.
      if (SETUP_CARD_TYPES.has(item.cardType)) return <SetupCardSlot cardId={item.cardId} botName={botName} />;
      return <TranscriptCard item={item} botName={botName} detail={detail} />;
    case "attachment":
      return <AttachmentView item={item} sessionId={sessionId} />;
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
      return (
        <div role="alert" className={s.error}>
          <p className={s.errorText}>{item.message}</p>
          {retry !== undefined ? (
            <Button onClick={() => { onReply(retry); }}>{pages.chat.tryAgain}</Button>
          ) : (
            <Button onClick={onAsk}>{pages.actions.ask}</Button>
          )}
        </div>
      );
    case "stopped":
      return <p className={s.stopped}>{pages.chat.stopped}</p>;
  }
}

/** Cards that wait on you: a new one off screen gets the pointer. */
const LIVE: ReadonlySet<ChatCard["kind"]> = new Set(["approval", "ghost-approval", "question", "ghost-question"]);

/** The live card a transcript card stands for (its id is the approval or question id). */
const liveKey = (item: Item & { type: "card" }): string | undefined => {
  const kind = cardKind(item.cardType);
  return kind === "approval" ? `ap:${item.cardId}` : kind === "question" ? `q:${item.cardId}` : undefined;
};

/**
 * The thread's rows in order. Load earlier first; a card sits where it came: after the row that
 * was last when this app first saw it (`afterSeq`), so later messages go after it (S06). A
 * transcript card whose ask is live is drawn as that card, in the transcript's place, once. An
 * error row offers your last message again (S04).
 */
function threadEntries(p: Pick<ThreadProps, "hasOlder" | "items" | "offers" | "cards" | "pending" | "streaming" | "stopping">): Entry[] {
  const byKey = new Map(p.cards.map((c) => [c.key, c]));
  const inPlace = new Set<string>();
  for (const item of p.items) {
    const k = item.type === "card" ? liveKey(item) : undefined;
    if (k !== undefined && byKey.has(k)) inPlace.add(k);
  }
  const timed = p.cards.filter((c) => c.afterSeq !== undefined && !inPlace.has(c.key)).sort((a, b) => (a.afterSeq ?? 0) - (b.afterSeq ?? 0));
  const out: Entry[] = [];
  if (p.hasOlder) out.push({ kind: "more", key: "more" });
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
  let lastUser: string | undefined;
  for (const item of p.items) {
    flushBefore(item.seq);
    if (item.type === "message" && item.role === "user") lastUser = item.full;
    const k = item.type === "card" ? liveKey(item) : undefined;
    const live = k === undefined ? undefined : byKey.get(k);
    if (k !== undefined && drawn.has(k)) continue;
    if (k !== undefined) drawn.add(k);
    if (live) out.push({ kind: "card", key: live.key, card: live });
    else out.push({ kind: "item", key: item.key, item, retry: item.type === "error" ? lastUser : undefined });
  }
  flushBefore(Infinity);
  for (const offer of p.offers) out.push({ kind: "offer", key: `o${offer.file_id}`, offer });
  for (const card of p.cards) if (card.afterSeq === undefined && !inPlace.has(card.key)) out.push({ kind: "card", key: card.key, card });
  for (const b of p.pending) out.push({ kind: "pending", key: `pending:${b.key}`, bubble: b });
  if (p.streaming) out.push({ kind: "streaming", key: "streaming", text: p.streaming });
  else if (p.stopping) out.push({ kind: "stopping", key: "stopping" });
  return out;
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

/** A tool call (Detailed): name and a status dot; it opens to the args and the output, with Copy. */
function ToolRow({ item }: { item: ToolItem }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const t = pages.chat.tool;
  const status = item.ok === undefined ? t.running : item.ok ? t.ok : t.failed;
  return (
    <div>
      <button type="button" className={s.tool} aria-expanded={open} aria-controls={id} onClick={() => { setOpen((o) => !o); }}>
        <span className={s.toolDot} data-ok={item.ok === undefined ? undefined : String(item.ok)} aria-hidden="true" />
        <span className={s.mono}>{item.name}</span>
        <span className={item.ok === false ? s.bad : item.ok ? s.ok : undefined}>{status}</span>
      </button>
      {open && (
        <div id={id} className={s.toolBody}>
          {item.argsText && (
            <>
              <span className={s.toolLabel}>{t.args}</span>
              <p className={s.toolArgs} title={item.argsText}>{item.argsText}</p>
            </>
          )}
          {item.outputFull && (
            <>
              <span className={s.toolLabel}>{t.output}</span>
              <pre className={s.toolOut}>{item.outputText}</pre>
              {item.truncated && <p className={s.cut}>{pages.chat.cut}</p>}
              <div className={s.msgFoot}>
                <CopyButton text={item.outputFull} className={s.copy} />
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** An attachment: the picture comes through `attachment.get` here, so the card stays pure. */
function AttachmentView({ item, sessionId }: { item: AttachmentItem; sessionId: string | undefined }) {
  const src = useAttachmentImage(sessionId, item.fileId, item.mime.startsWith("image/"));
  return <AttachmentCard name={item.name} mime={item.mime} size={item.size} caption={item.caption} src={src} />;
}
