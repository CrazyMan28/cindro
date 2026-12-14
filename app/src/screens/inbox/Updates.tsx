/**
 * Updates (S09, DESIGN §6.8): briefs and alerts Core sent (opened in place, acked once), what
 * Cindro told you about (with its chips), and what bots want to keep (Approve or Reject). Filters:
 * Briefs, Alerts, Reviews.
 */
import { useNavigate } from "@tanstack/react-router";
import { useId, useState } from "react";
import { inbox as t, pages } from "../../copy/strings";
import { type ItemAction, type Notification, type ProactiveItem, type Proposal } from "../../protocol/contractA/methods/inbox";
import { aboutIds, agoWords, allLists, type HandledRow, useHandled, reviewText, senderName, useAckNotification, useBotName, useBotsById, useItemAct, useItems, useNotifications, useReviewAct, useReviews } from "../../services/inbox";
import { useMinuteNow } from "../../services/home";
import { EXEC_BOT } from "../../store/selectors/activity";
import { EmptyState } from "../../ui/EmptyState";
import { ErrorState } from "../../ui/ErrorState";
import { Skeleton } from "../../ui/Skeleton";
import { Filters } from "./Filters";
import { Chevron, Row, RowList, Unfold } from "./Row";
import * as s from "./inbox.css";

type Kind = "briefs" | "alerts" | "reviews" | "handled";
type Entry =
  | { key: string; at: number; kind: Kind; h: HandledRow; type: "handled" }
  | { key: string; at: number; kind: Kind; n: Notification; type: "notify" }
  | { key: string; at: number; kind: Kind; item: ProactiveItem; type: "item" }
  | { key: string; at: number; kind: Kind; p: Proposal; type: "review" };

const BRIEFY = /brief|recap|digest|prep/;
const URGENT: ReadonlySet<string> = new Set(["high", "urgent", "critical"]);
const sourceWord = (source: string): string => (t.sources as Record<string, string>)[source] ?? t.update;
const kindWord = (kind: string): string => (t.kinds as Record<string, string>)[kind] ?? "";
const notifyLabel = (kind: string) => (BRIEFY.test(kind) ? t.brief : kind === "alert" ? t.alert : kind === "reminder" ? t.reminder : kind === "task_done" ? t.done : t.update);
const reviewLabel = (kind: string) => (kind === "memory" ? t.review.memory : kind === "skill" ? t.review.skill : kind === "calendar" ? t.review.calendar : t.review.other);

function NotifyRow({ n, now, index }: { n: Notification; now: number; index: number }) {
  const bots = useBotsById();
  const nameOf = useBotName();
  const ack = useAckNotification();
  const [open, setOpen] = useState(false);
  const id = n.agent || EXEC_BOT;
  // Core titles some notifications with the bot's own name (task_done): the body says more.
  const titled = n.title !== "" && n.title !== nameOf(id);
  const head = titled ? n.title : n.body || n.title;
  return (
    <Row rowKey={`notify:${String(n.id)}`} index={index} bot={bots.get(id)} fallbackName={nameOf(id)} source={t.source(nameOf(id), notifyLabel(n.kind))} time={agoWords(n.sent_at || n.created, now)} {...(URGENT.has(n.urgency) ? { tone: "urgent" as const } : {})} {...(n.state !== "acked" && !open ? { dot: "new" as const } : {})}>
      <button
        type="button"
        className={s.title}
        aria-expanded={open}
        onClick={() => {
          setOpen((o) => !o);
          ack(n);
        }}
      >
        <span className={s.titleText}>{head}</span>
        {titled && n.body && <Chevron />}
      </button>
      <Unfold open={open && titled && n.body !== ""}><p className={s.body}>{n.body}</p></Unfold>
    </Row>
  );
}

/** Done and Later in view; the rarer chips under More (BRIEF §2.4). */
const MAIN_CHIPS: readonly ItemAction[] = ["done", "later"];
const MORE_CHIPS: readonly ItemAction[] = ["not_important", "important_sender", "mute_sender"];

function ItemRow({ item, now, act, rollback, index }: { item: ProactiveItem; now: number; act: ReturnType<typeof useItemAct>["act"]; rollback: boolean; index: number }) {
  const bots = useBotsById();
  const nameOf = useBotName();
  const [more, setMore] = useState(false);
  const titleId = useId();
  const who = senderName(item.sender);
  const title = item.subject || item.summary;
  const words = [sourceWord(item.source), who || kindWord(item.kind)].filter(Boolean);
  const chip = (a: ItemAction) => (
    <button key={a} type="button" className={s.chip} aria-describedby={titleId} onClick={() => { act(item, a); }}>
      {t.chips[a as keyof typeof t.chips]}
    </button>
  );
  return (
    <Row
      rowKey={`item:${String(item.id)}`}
      index={index}
      bot={bots.get(EXEC_BOT)}
      fallbackName={who || nameOf(EXEC_BOT)}
      source={[nameOf(EXEC_BOT), ...words].join(" · ")}
      time={agoWords(item.told_at || item.created, now)}
      rollback={rollback}
      swipe={{ right: () => { act(item, "done"); }, left: () => { act(item, "later"); } }}
      after={
        <div className={s.actions} data-reveal="hover">
          {MAIN_CHIPS.map(chip)}
          {more && MORE_CHIPS.filter((a) => item.sender || (a !== "mute_sender" && a !== "important_sender")).map(chip)}
          {!more && (
            <button type="button" className={s.chip} aria-expanded={false} aria-describedby={titleId} onClick={() => { setMore(true); }}>
              {t.more}
            </button>
          )}
        </div>
      }
    >
      <p id={titleId} className={s.plainTitle}>{title}</p>
      {item.subject && item.summary && <p className={s.body}>{item.summary}</p>}
    </Row>
  );
}

function ReviewRow({ p, now, answer, rollback, waiting, index }: { p: Proposal; now: number; answer: ReturnType<typeof useReviewAct>["act"]; rollback: boolean; waiting: boolean; index: number }) {
  const bots = useBotsById();
  const nameOf = useBotName();
  const titleId = useId();
  return (
    <Row
      rowKey={`review:${String(p.id)}`}
      index={index}
      bot={bots.get(p.by)}
      fallbackName={nameOf(p.by)}
      source={t.source(nameOf(p.by), reviewLabel(p.kind))}
      time={agoWords(p.created, now)}
      dot="waits"
      rollback={rollback}
      after={
        <div className={s.actions}>
          {waiting ? (
            <span className={s.status} data-tone="needs" role="status">{t.checking}</span>
          ) : (
            <>
              <button type="button" className={s.primary} aria-describedby={titleId} onClick={() => { answer(p, true); }}>{t.approve}</button>
              <button type="button" className={s.chip} aria-describedby={titleId} onClick={() => { answer(p, false); }}>{t.reject}</button>
            </>
          )}
        </div>
      }
    >
      <p id={titleId} className={s.plainTitle}>{reviewText(p)}</p>
    </Row>
  );
}

/** What waited on you and is over today (DESIGN §2 handled receipts): no action, just how it ended. */
function HandledItem({ h, now, index }: { h: HandledRow; now: number; index: number }) {
  const bots = useBotsById();
  const nameOf = useBotName();
  return (
    <Row rowKey={h.key} index={index} bot={bots.get(h.botId)} fallbackName={nameOf(h.botId)} source={t.source(nameOf(h.botId), h.how)} time={agoWords(h.at, now)}>
      <p className={s.plainTitle}>{h.text}</p>
    </Row>
  );
}

export function Updates() {
  const notes = useNotifications();
  const items = useItems();
  const reviews = useReviews();
  const lists = allLists(notes, items, reviews);
  if (lists.error !== undefined) return <ErrorState what={t.updatesFailed} why={lists.error} action={{ label: t.tryAgain, onClick: lists.retry }} />;
  return (
    <Skeleton loading={!lists.loaded} onRetry={lists.retry}>
      {lists.loaded && <UpdatesList notes={notes.rows} items={items.rows} known={items.all} reviews={reviews.rows} />}
    </Skeleton>
  );
}

function UpdatesList({ notes, items, known, reviews }: { notes: Notification[]; items: ProactiveItem[]; known: ReadonlySet<number>; reviews: Proposal[] }) {
  const handled = useHandled();
  const { gone: itemsGone, rollback: itemsBack, act } = useItemAct(notes);
  const { gone: reviewsGone, rollback: reviewsBack, waiting, act: answer } = useReviewAct();
  const now = useMinuteNow();
  const navigate = useNavigate();
  const [pick, setPick] = useState<"all" | Kind>("all");
  // A notification about a review, or about items listed here, is that row: shown once, there.
  const own = notes.filter((n) => {
    const about = aboutIds(n);
    return about.proposal === undefined && !(about.items.length > 0 && about.items.every((id) => known.has(id)));
  });
  const entries: Entry[] = [
    ...own.map((n): Entry => ({ key: `notify:${String(n.id)}`, at: n.sent_at || n.created, kind: BRIEFY.test(n.kind) ? "briefs" : "alerts", n, type: "notify" })),
    ...items.filter((i) => !itemsGone.has(i.id)).map((item): Entry => ({ key: `item:${String(item.id)}`, at: item.told_at || item.created, kind: "alerts", item, type: "item" })),
    ...reviews.filter((p) => !reviewsGone.has(p.id)).map((p): Entry => ({ key: `review:${String(p.id)}`, at: p.created, kind: "reviews", p, type: "review" })),
    ...handled.map((h): Entry => ({ key: h.key, at: h.at, kind: "handled", h, type: "handled" })),
  ].sort((a, b) => b.at - a.at);
  if (entries.length === 0) {
    return <EmptyState title={pages.inbox.empty.updates} action={{ label: pages.actions.backToToday, onClick: () => { void navigate({ to: "/home" }); } }} />;
  }
  const shown = pick === "all" ? entries : entries.filter((e) => e.kind === pick);
  const options = [
    { id: "all", label: t.all },
    { id: "briefs", label: t.filters.briefs },
    { id: "alerts", label: t.filters.alerts },
    { id: "reviews", label: t.filters.reviews },
    ...(handled.length > 0 ? [{ id: "handled", label: t.filters.handled }] : []),
  ];
  return (
    <>
      <Filters options={options} value={pick} onChange={(id) => { setPick(id as "all" | Kind); }} />
      {shown.length === 0 ? (
        <EmptyState title={t.nothingHere} action={{ label: t.showAll, onClick: () => { setPick("all"); } }} />
      ) : (
        <RowList label={t.segment.updates}>
          {shown.map((e, i) =>
            e.type === "handled" ? <HandledItem key={e.key} h={e.h} now={now} index={i} /> : e.type === "notify" ? <NotifyRow key={e.key} n={e.n} now={now} index={i} /> : e.type === "item" ? <ItemRow key={e.key} item={e.item} now={now} act={act} rollback={itemsBack.has(e.item.id)} index={i} /> : <ReviewRow key={e.key} p={e.p} now={now} answer={answer} rollback={reviewsBack.has(e.p.id)} waiting={waiting.has(e.p.id)} index={i} />,
          )}
        </RowList>
      )}
    </>
  );
}
