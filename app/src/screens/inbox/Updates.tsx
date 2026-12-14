/**
 * Updates (S09, DESIGN §6.8): briefs and alerts Core sent (opened in place, acked once), what
 * Cindro told you about (with its chips), and what bots want to keep (Approve or Reject). Filters:
 * Briefs, Alerts, Reviews.
 */
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { inbox as t, pages } from "../../copy/strings";
import { ITEM_ACTIONS, type Notification, type ProactiveItem, type Proposal } from "../../protocol/contractA/methods/inbox";
import { agoWords, senderName, useAckNotification, useBotName, useBotsById, useItemAct, useItems, useNotifications, useReviewAct, useReviews } from "../../services/inbox";
import { useShownAt } from "../../services/panel";
import { useReview, type ReviewView } from "../../services/memory";
import { EXEC_BOT } from "../../store/selectors/activity";
import { EmptyState } from "../../ui/EmptyState";
import { Filters } from "./Filters";
import { ReviewWords } from "./ReviewWords";
import { Row } from "./Row";
import * as s from "./inbox.css";

type Kind = "briefs" | "alerts" | "reviews";
type Entry =
  | { key: string; at: number; kind: Kind; n: Notification; type: "notify" }
  | { key: string; at: number; kind: Kind; item: ProactiveItem; type: "item" }
  | { key: string; at: number; kind: Kind; p: Proposal; type: "review" };

const BRIEFY = /brief|recap|digest|prep/;
const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1);
const notifyLabel = (kind: string) => (BRIEFY.test(kind) ? t.brief : kind === "alert" ? t.alert : kind === "reminder" ? t.reminder : t.update);
const reviewLabel = (kind: string) => (kind === "memory" ? t.review.memory : kind === "skill" ? t.review.skill : kind === "calendar" ? t.review.calendar : t.review.other);

function NotifyRow({ n, now, index }: { n: Notification; now: number; index: number }) {
  const bots = useBotsById();
  const nameOf = useBotName();
  const ack = useAckNotification();
  const [open, setOpen] = useState(false);
  const id = n.agent || EXEC_BOT;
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
        {n.title || n.body}
      </button>
      {open && n.title && n.body && <p className={s.body}>{n.body}</p>}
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

/** What the review wants, by what it would do (a forget is not "wants to remember"). */
const reviewHead = (kind: string, view: ReviewView["kind"]) =>
  view === "forget" ? t.review.forget : view === "replaceSkill" || view === "skillChange" ? t.review.changeSkill : reviewLabel(kind);

function ReviewRow({ p, now, answer, index }: { p: Proposal; now: number; answer: ReturnType<typeof useReviewAct>["answer"]; index: number }) {
  const bots = useBotsById();
  const nameOf = useBotName();
  const { view, canApply } = useReview(p.payload);
  return (
    <Row
      rowKey={`review:${String(p.id)}`}
      index={index}
      bot={bots.get(p.by)}
      fallbackName={nameOf(p.by)}
      source={t.source(nameOf(p.by), reviewHead(p.kind, view.kind))}
      time={agoWords(p.created, now)}
      dot="waits"
      after={
        <div className={s.actions}>
          {canApply && <button type="button" className={s.primary} onClick={() => { answer(p, true); }}>{t.approve}</button>}
          <button type="button" className={s.chip} onClick={() => { answer(p, false); }}>{canApply ? t.reject : t.notNow}</button>
        </div>
      }
    >
      <ReviewWords p={p} view={view} />
    </Row>
  );
}

export function Updates() {
  const notes = useNotifications();
  const items = useItems();
  const reviews = useReviews();
  const { gone: itemsGone, act } = useItemAct();
  const { gone: reviewsGone, answer } = useReviewAct();
  const now = useShownAt();
  const navigate = useNavigate();
  const [pick, setPick] = useState<"all" | Kind>("all");
  if (!notes.loaded || !items.loaded || !reviews.loaded) return null;
  const entries: Entry[] = [
    ...notes.rows.map((n): Entry => ({ key: `notify:${String(n.id)}`, at: n.sent_at || n.created, kind: BRIEFY.test(n.kind) ? "briefs" : "alerts", n, type: "notify" })),
    ...items.rows.filter((i) => !itemsGone.has(i.id)).map((item): Entry => ({ key: `item:${String(item.id)}`, at: item.told_at || item.created, kind: "alerts", item, type: "item" })),
    ...reviews.rows.filter((p) => !reviewsGone.has(p.id)).map((p): Entry => ({ key: `review:${String(p.id)}`, at: p.created, kind: "reviews", p, type: "review" })),
  ].sort((a, b) => b.at - a.at);
  // Empty is what Core says; a row acted on here leaves the list in place until Core reads again.
  if (notes.rows.length + items.rows.length + reviews.rows.length === 0) {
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
      <ul className={s.list} aria-label={t.segment.updates}>
        {shown.map((e, i) =>
          e.type === "notify" ? <NotifyRow key={e.key} n={e.n} now={now} index={i} /> : e.type === "item" ? <ItemRow key={e.key} item={e.item} now={now} act={act} index={i} /> : <ReviewRow key={e.key} p={e.p} now={now} answer={answer} index={i} />,
        )}
      </ul>
    </>
  );
}
