/**
 * Today (S02, BRIEF §3, FEATURES P.home-dashboard): Needs you (each live approval and question,
 * oldest first, opening its chat), Happening now (the live work), Coming up (the next routines
 * and check-ins, counting down), the live cards pinned from a canvas (L03) and the quiet
 * "Finish setting up" tray. Claims nothing before
 * Core has spoken (X9); offline, the alert stays and the last known times show, with their age.
 */
import { useNavigate } from "@tanstack/react-router";
import { motion as m } from "motion/react";
import { Fragment, type ReactNode } from "react";
import { LiveCard } from "../../cards/LiveCard";
import { useCard, useCardPins } from "../../services/widgets";
import { cards, errors, pages, shell as shellCopy } from "../../copy/strings";
import { motion, reduced } from "../../design/motion";
import { fromAgo } from "../../query/persist";
import { useComingUp, useMinuteNow, useSetupLeft } from "../../services/home";
import { useAppData, useReadiness, useRetry } from "../../services/services";
import * as shell from "../../shell/shell.css";
import { useUrlLayer } from "../../shell/urlLayer";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { Button } from "../../ui/Button";
import { ErrorState } from "../../ui/ErrorState";
import { Skeleton } from "../../ui/Skeleton";
import * as s from "./home.css";
import { countdown, type HomeSection, HOME_SECTIONS, happeningItems, needsYouItems, sectionDelay, type Upcoming } from "./model";

const copy = pages.home;
const WHEN = new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });

export function Home() {
  const readiness = useReadiness();
  const retry = useRetry();
  const navigate = useNavigate();
  const now = useMinuteNow();
  const coming = useComingUp(now);
  return (
    <div className={shell.page}>
      <h1 className={shell.h1}>{copy.title}</h1>
      <p className={shell.lede}>{copy.lede}</p>
      <div className={shell.sections}>
        {readiness === "none" && (
          <ErrorState
            what={errors.offline.what}
            why={errors.offline.why}
            action={{ label: shellCopy.connect, onClick: () => { void navigate({ to: "/connect" }); } }}
          />
        )}
        {readiness === "offline" && (
          <>
            <ErrorState what={errors.offline.what} why={errors.offline.why} action={{ label: errors.offline.fix, onClick: retry }} />
            {coming.updatedAt !== undefined && coming.items.length > 0 && (
              <Part name="coming-up" order={0}>
                <p className={s.fresh}>{fromAgo(coming.updatedAt, now)}</p>
                <ComingUpList items={coming.items} now={now} />
              </Part>
            )}
          </>
        )}
        {(readiness === "loading" || readiness === "ready") && (
          <Skeleton loading={readiness === "loading"} onRetry={retry}>
            <SetupTray />
            {HOME_SECTIONS.map((name, i) => (
              <Fragment key={name}>
                <Part name={name} order={i}>
                  {name === "needs-you" && <NeedsYou now={now} />}
                  {name === "happening" && <Happening />}
                  {name === "coming-up" &&
                    (coming.items.length > 0 ? <ComingUpList items={coming.items} now={now} /> : <p className={shell.sectionBody}>{copy.comingUp.empty}</p>)}
                </Part>
                {name === "needs-you" && <PinnedCards order={i + 1} />}
              </Fragment>
            ))}
          </Skeleton>
        )}
      </div>
    </div>
  );
}

const TITLES: Record<HomeSection, string> = {
  "needs-you": copy.needsYou.title,
  happening: copy.happening.title,
  "coming-up": copy.comingUp.title,
};

function Part({ name, order, children }: { name: HomeSection; order: number; children: ReactNode }) {
  const reducedMotion = useReducedMotion();
  return (
    <m.section
      className={shell.section}
      aria-label={TITLES[name]}
      data-section={name}
      data-order={String(order)}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...reduced(motion.card, reducedMotion), delay: reducedMotion ? 0 : sectionDelay(order) }}
    >
      <h2 className={shell.sectionTitle}>{TITLES[name]}</h2>
      {children}
    </m.section>
  );
}

/** L03: the cards pinned from a bot's canvas, live; no part at all without one. */
function PinnedCards({ order }: { order: number }) {
  const pins = useCardPins();
  const reducedMotion = useReducedMotion();
  if (pins.length === 0) return null;
  return (
    <m.section
      className={shell.section}
      aria-label={copy.pinned.title}
      data-section="pinned"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...reduced(motion.card, reducedMotion), delay: reducedMotion ? 0 : sectionDelay(order) }}
    >
      <h2 className={shell.sectionTitle}>{copy.pinned.title}</h2>
      <div className={s.pinned}>
        {pins.map((p) => <PinnedCard key={`${p.sessionId}:${p.cardId}`} sessionId={p.sessionId} cardId={p.cardId} />)}
      </div>
    </m.section>
  );
}

function PinnedCard({ sessionId, cardId }: { sessionId: string; cardId: string }) {
  const { card, settled } = useCard(sessionId, cardId);
  if (card) return <LiveCard sessionId={sessionId} cardId={cardId} title={card.title} spec={card.spec} place="home" />;
  if (!settled) return null;
  return <LiveCard sessionId={sessionId} cardId={cardId} title={cards.live.untitled} spec={undefined} place="home" />;
}

function SetupTray() {
  const left = useSetupLeft();
  const navigate = useNavigate();
  if (left === null) return null;
  return (
    <button type="button" className={s.tray} onClick={() => { void navigate({ to: "/setup" }); }}>
      {copy.setupLeft(left)}
    </button>
  );
}

function NeedsYou({ now }: { now: number }) {
  const approvals = useAppData((d) => d.approvals);
  const questions = useAppData((d) => d.questions);
  const sessionBots = useAppData((d) => d.sessionBots);
  const navigate = useNavigate();
  const items = needsYouItems(approvals, questions, now);
  const toInbox = () => { void navigate({ to: "/inbox/$segment", params: { segment: "needs-you" } }); };
  if (items.length === 0) return <p className={shell.sectionBody}>{copy.needsYou.empty}</p>;
  return (
    <>
      <ul className={s.list}>
        {items.map((it) => {
          const bot = sessionBots[it.sessionId];
          const open = () => {
            if (bot && it.sessionId) void navigate({ to: "/team/$botId/s/$sessionId", params: { botId: bot, sessionId: it.sessionId } });
            else toInbox();
          };
          return (
            <li key={`${it.kind}:${it.id}`}>
              <button type="button" className={s.action} onClick={open}>
                <span className={s.title}>{it.text}</span>
                <span className={s.kind}>{it.kind === "approval" ? copy.approvalKind : copy.questionKind}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className={s.summary}>
        <p className={shell.sectionBody}>{copy.waiting(items.length)}</p>
        <Button onClick={toInbox}>{pages.actions.openInbox}</Button>
      </div>
    </>
  );
}

function Happening() {
  const jobs = useAppData((d) => d.jobs);
  const ask = useUrlLayer("ask");
  const items = happeningItems(jobs);
  if (items.length === 0) {
    return (
      <>
        <p className={shell.sectionBody}>{copy.happening.empty}</p>
        <Button className={shell.sectionAction} onClick={() => { ask.open(ask.value ?? ""); }}>
          {pages.actions.giveTask}
        </Button>
      </>
    );
  }
  return (
    <ul className={s.list}>
      {items.map((w) => (
        <li key={w.id} className={s.row}>
          <span className={s.title}>{w.title}</span>
          <span className={s.meta}>{w.state === "needs_input" ? copy.waitingFor : null}</span>
          {w.status && <span className={s.sub}>{w.status}</span>}
        </li>
      ))}
    </ul>
  );
}

function ComingUpList({ items, now }: { items: Upcoming[]; now: number }) {
  return (
    <ul className={s.list}>
      {items.map((u) => (
        <li key={u.id} className={s.row}>
          <span className={s.title}>{u.name}</span>
          <time className={s.when} dateTime={new Date(u.at).toISOString()}>
            {countdown(u.at, now, WHEN)}
          </time>
        </li>
      ))}
    </ul>
  );
}
