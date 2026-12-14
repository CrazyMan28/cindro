/**
 * Updates (S09, DESIGN §6.8): briefs and alerts Core sent (opened in place, acked once), what
 * Cindro told you about (with its chips), and what bots want to keep (Approve or Reject). Filters:
 * Briefs, Alerts, Reviews.
 */
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { inbox as t, pages } from "../../copy/strings";
import { ITEM_ACTIONS, type Notification, type ProactiveItem, type Proposal } from "../../protocol/contractA/methods/inbox";
import { aboutIds, agoWords, allLists, reviewText, senderName, useAckNotification, useBotName, useBotsById, useItemAct, useItems, useNotifications, useReviewAct, useReviews } from "../../services/inbox";
import { useShownAt } from "../../services/panel";
import { EXEC_BOT } from "../../store/selectors/activity";
import { EmptyState } from "../../ui/EmptyState";
import { ErrorState } from "../../ui/ErrorState";
import { Skeleton } from "../../ui/Skeleton";
import { Filters } from "./Filters";
import { Row } from "./Row";
import * as s from "./inbox.css";

type Kind = "briefs" | "alerts" | "reviews";
type Entry =
  | { key: string; at: number; kind: Kind; n: Notification; type: "notify" }
  | { key: string; at: number; kind: Kind; item: ProactiveItem; type: "item" }
  | { key: string; at: number; kind: Kind; p: Proposal; type: "review" };

const BRIEFY = /brief|recap|digest|prep/;
const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);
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
    <Row rowKey={`notify:${String(n.id)}`} index={index} bot={bots.get(id)} fallbackName={nameOf(id)} source={t.source(nameOf(id), notifyLabel(n.kind))} time={agoWords(n.sent_at || n.created, now)} {...(n.state !== "acked" && !open ? { dot: "new" as const } : {})}>
      <button
        type="button"
        className={s.title}
        aria-expanded={open}
        onClick={() => {
          setOpen((o) => !o);
          ack(n);
        }}
      >
        {head}
      </button>
      {open && titled && n.body && <p className={s.body}>{n.body}</p>}
    </Row>
  );
}

function ItemRow({ item, now, act, index }: { item: ProactiveItem; now: number; act: ReturnType<typeof useItemAct>["act"]; index: number }) {
  const bots = useBotsById();
  const who = senderName(item.sender);
  const title = item.subject || item.summary;
  return (
    <Row
      rowKey={`item:${String(item.id)}`}
      index={index}
      bot={bots.get(EXEC_BOT)}
      fallbackName={who || item.source}
      source={t.source(cap(item.source) || t.update, who || item.kind)}
      time={agoWords(item.told_at || item.created, now)}
      after={
        <div className={s.actions}>
          {ITEM_ACTIONS.filter((a) => a !== "dismiss" && (item.sender || (a !== "mute_sender" && a !== "important_sender"))).map((a) => (
            <button key={a} type="button" className={s.chip} onClick={() => { act(item, a); }}>
              {t.chips[a as keyof typeof t.chips]}
            </button>
          ))}
        </div>
      }
    >
      <p className={s.plainTitle}>{title}</p>
      {item.subject && item.summary && <p className={s.body}>{item.summary}</p>}
    </Row>
  );
}

function ReviewRow({ p, now, answer, index }: { p: Proposal; now: number; answer: ReturnType<typeof useReviewAct>["answer"]; index: number }) {
  const bots = useBotsById();
  const nameOf = useBotName();
  return (
    <Row
      rowKey={`review:${String(p.id)}`}
      index={index}
      bot={bots.get(p.by)}
      fallbackName={nameOf(p.by)}
      source={t.source(nameOf(p.by), reviewLabel(p.kind))}
      time={agoWords(p.created, now)}
      dot="waits"
      after={
        <div className={s.actions}>
          <button type="button" className={s.primary} onClick={() => { answer(p, true); }}>{t.approve}</button>
          <button type="button" className={s.chip} onClick={() => { answer(p, false); }}>{t.reject}</button>
        </div>
      }
    >
      <p className={s.plainTitle}>{reviewText(p)}</p>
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
  const { gone: itemsGone, act } = useItemAct(notes);
  const { gone: reviewsGone, answer } = useReviewAct();
  const now = useShownAt();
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
  ];
  return (
    <>
      <Filters options={options} value={pick} onChange={(id) => { setPick(id as "all" | Kind); }} />
      {shown.length === 0 ? (
        <EmptyState title={t.nothingHere} action={{ label: t.showAll, onClick: () => { setPick("all"); } }} />
      ) : (
        <ul className={s.list} aria-label={t.segment.updates}>
          {shown.map((e, i) =>
            e.type === "notify" ? <NotifyRow key={e.key} n={e.n} now={now} index={i} /> : e.type === "item" ? <ItemRow key={e.key} item={e.item} now={now} act={act} index={i} /> : <ReviewRow key={e.key} p={e.p} now={now} answer={answer} index={i} />,
          )}
        </ul>
      )}
    </>
  );
}
