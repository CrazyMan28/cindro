/**
 * Today (S02, BRIEF §3, FEATURES P.home-dashboard): the executive's face with a greeting, the
 * date and a live summary; then Needs you (approvals, questions, broken sign-ins and suggestions,
 * each opening where it is handled), Happening now (the live work, opening its chat), Coming up
 * (the next routines, counting down, opening their bot), the latest briefing and the quiet
 * "Finish setting up" tray. Claims nothing before Core has spoken (X9); offline, the alert stays
 * with what was waiting and the last known times, labelled with their age.
 */
import { useNavigate } from "@tanstack/react-router";
import { AnimatePresence, motion as m } from "motion/react";
import { type ReactNode, useState } from "react";
import { pages, ui } from "../../copy/strings";
import { motion, reduced } from "../../design/motion";
import { tokens } from "../../design/tokens";
import { Face } from "../../face/Face";
import { toFaceState } from "../../face/faceState";
import type { StateName } from "../../face/spec";
import { fromAgo } from "../../query/persist";
import { Ready } from "../../routes/pages";
import {
  type BotLook,
  type ComingUp,
  useBotLooks,
  useComingUp,
  useHomeSummary,
  useMinuteNow,
  useNeedsYouItems,
  useSetupLeft,
  useWithHandled,
} from "../../services/home";
import { useAppData, useReadiness } from "../../services/services";
import { useActiveMode } from "../../services/status";
import { useWindowWidth } from "../../shell/hooks";
import { sizeClass } from "../../shell/layout";
import { modeLabel } from "../../shell/modeChipText";
import * as shell from "../../shell/shell.css";
import { useUrlLayer } from "../../shell/urlLayer";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { EXEC_BOT } from "../../store/selectors/activity";
import { Button } from "../../ui/Button";
import { EmptyState } from "../../ui/EmptyState";
import { ErrorState } from "../../ui/ErrorState";
import { ReceiptPill } from "../../ui/ReceiptPill";
import { moveInList } from "../../ui/roving";
import { Skeleton } from "../../ui/Skeleton";
import * as s from "./home.css";
import { KindGlyph } from "./KindGlyph";
import {
  ago,
  countdown,
  enterFrom,
  greeting,
  type HomeSection,
  happeningItems,
  homeOrder,
  kindLabel,
  type NeedsItem,
  ranFor,
  rowDelay,
  sectionDelay,
  summaryLine,
  type Upcoming,
  whenFormats,
  type WorkItem,
} from "./model";

const copy = pages.home;
const WHEN = whenFormats();
const DATE = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" });
const TIME = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

export function Home() {
  const now = useMinuteNow();
  const coming = useComingUp(now);
  const needs = useNeedsYouItems();
  return (
    <div className={shell.page}>
      <Hero needs={needs} coming={coming} now={now} />
      <div className={shell.sections}>
        <Ready offline={<Offline needs={needs} coming={coming} now={now} />}>
          <SetupTray />
          {homeOrder(needs.length).map((name, i) => (
            // The tray enters first; the parts one stagger step after each other (UI 10).
            <Part
              key={name}
              name={name}
              order={i}
              delayStep={i + 1}
              title={name === "needs-you" && needs.length > 0 ? copy.waiting(needs.length) : TITLES[name]}
              action={name === "needs-you" && needs.length > 0 ? <OpenInbox /> : undefined}
            >
              {name === "needs-you" && <NeedsYou items={needs} now={now} step={i + 1} />}
              {name === "happening" && <Happening now={now} step={i + 1} />}
              {name === "coming-up" && <ComingUpBody coming={coming} now={now} step={i + 1} />}
            </Part>
          ))}
          <BriefingCard now={now} delayStep={HOME_PARTS + 1} />
        </Ready>
      </div>
    </div>
  );
}

const HOME_PARTS = 3;

const TITLES: Record<HomeSection, string> = {
  "needs-you": copy.needsYou.title,
  happening: copy.happening.title,
  "coming-up": copy.comingUp.title,
};

/** The executive's face, the greeting, the date and time (and mode), and what's going on (UI 21). */
function Hero({ needs, coming, now }: { needs: NeedsItem[]; coming: ComingUp; now: number }) {
  const navigate = useNavigate();
  const summary = useHomeSummary();
  const ready = useReadiness() === "ready";
  const jobs = useAppData((d) => d.jobs);
  const mode = modeLabel(useActiveMode());
  const compact = sizeClass(useWindowWidth()) === "compact";
  const exec = summary?.executive;
  const running = happeningItems(jobs).filter((w) => w.state !== "needs_input").length;
  const date = new Date(now);
  const when = [greeting(date.getHours()), DATE.format(date), TIME.format(date), ...(mode ? [mode] : [])].join(" · ");
  const next = coming.items[0];
  return (
    <div className={s.hero}>
      {exec?.name && (
        <button
          type="button"
          className={s.heroFace}
          aria-label={copy.openBot(exec.name)}
          onClick={() => { void navigate({ to: "/team/$botId", params: { botId: EXEC_BOT } }); }}
        >
          <Face
            name={exec.name}
            {...(exec.face?.body ? { body: exec.face.body } : {})}
            color={exec.face?.colour ?? tokens.botPalette[0]}
            state={needs.some((n) => n.botId === EXEC_BOT) ? "approval" : toFaceState(exec.face?.state)}
            size={compact ? tokens.size.faceHeroCompact : tokens.size.faceHero}
            botId={EXEC_BOT}
          />
        </button>
      )}
      <div className={s.heroWords}>
        <h1 className={shell.h1}>{copy.title}</h1>
        <p className={s.greet}>{when}</p>
        <p className={shell.lede}>{ready ? summaryLine(needs.length, running, next && { name: next.name, at: next.at }, now, WHEN) : copy.lede}</p>
      </div>
    </div>
  );
}

function Part({
  name,
  order,
  delayStep,
  title,
  action,
  children,
}: {
  name: HomeSection;
  order: number;
  delayStep: number;
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const reducedMotion = useReducedMotion();
  return (
    <m.section
      className={shell.section}
      aria-label={TITLES[name]}
      data-section={name}
      data-order={String(order)}
      initial={enterFrom(reducedMotion)}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...reduced(motion.card, reducedMotion), delay: reducedMotion ? 0 : sectionDelay(delayStep) }}
    >
      <div className={s.head}>
        <h2 className={name === "needs-you" && title !== TITLES[name] ? s.kickerWaiting : shell.sectionTitle}>{title}</h2>
        {action}
      </div>
      {children}
    </m.section>
  );
}

/** Offline: what was waiting (no way to act on it here), and the last known times with their age. */
function Offline({ needs, coming, now }: { needs: NeedsItem[]; coming: ComingUp; now: number }) {
  const navigate = useNavigate();
  return (
    <>
      {needs.length > 0 && (
        <div className={s.offlineNote}>
          <p className={shell.sectionBody}>{copy.needsYou.wereWaiting(needs.length)}</p>
          <Button variant="quiet" onClick={() => { void navigate({ to: "/inbox/$segment", params: { segment: "needs-you" } }); }}>
            {pages.actions.openInbox}
          </Button>
        </div>
      )}
      {coming.updatedAt !== undefined && coming.items.length > 0 && (
        <Part name="coming-up" order={0} delayStep={0} title={TITLES["coming-up"]} action={<span className={s.fresh}>{fromAgo(coming.updatedAt, now)}</span>}>
          <ComingUpList items={coming.items} now={now} step={0} />
        </Part>
      )}
    </>
  );
}

/** The quiet "Finish setting up · N left" tray (BRIEF §3, §6.16): a small ring of what's done. */
function SetupTray() {
  const setup = useSetupLeft();
  const navigate = useNavigate();
  const reducedMotion = useReducedMotion();
  if (setup === null) return null;
  const ring = tokens.size.setupRing;
  const r = (ring - tokens.size.ringStroke) / 2;
  const length = 2 * Math.PI * r;
  return (
    <m.div className={s.trayWrap} initial={enterFrom(reducedMotion)} animate={{ opacity: 1, y: 0 }} transition={reduced(motion.card, reducedMotion)}>
      <button type="button" className={s.tray} onClick={() => { void navigate({ to: "/setup" }); }}>
        <svg className={s.trayRing} viewBox={`0 0 ${String(ring)} ${String(ring)}`} aria-hidden="true">
          <circle className={s.trayTrack} cx={ring / 2} cy={ring / 2} r={r} />
          <circle
            className={s.trayDone}
            cx={ring / 2}
            cy={ring / 2}
            r={r}
            strokeDasharray={`${String(length)} ${String(length)}`}
            strokeDashoffset={setup.total > 0 ? length * (1 - setup.done / setup.total) : length}
          />
        </svg>
        <span>{copy.setupLeft(setup.left)}</span>
        <span className={s.chevron} aria-hidden="true" />
      </button>
    </m.div>
  );
}

/** The ids a list held when it first appeared: those rows stagger in, later ones just arrive. */
function useFirstIds(ids: string[]): ReadonlySet<string> {
  const [first] = useState(() => new Set(ids));
  return first;
}

/**
 * One list row that moves in place (MOTION §1, UI 1): it rises in (staggered after its card on
 * first appearance), slides when rows above it come and go, and fades out when it leaves.
 */
function Row({ index, step, first, children }: { index: number; step: number; first: boolean; children: ReactNode }) {
  const reducedMotion = useReducedMotion();
  return (
    <m.li
      layout={reducedMotion ? false : "position"}
      initial={enterFrom(reducedMotion)}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      transition={{ ...reduced(motion.card, reducedMotion), delay: first && !reducedMotion ? rowDelay(step, index) : 0 }}
    >
      {children}
    </m.li>
  );
}

function BotFace({ look, botId, state }: { look: BotLook | undefined; botId: string | undefined; state: StateName }) {
  if (!look) return <span className={s.faceSlot} aria-hidden="true" />;
  return (
    <span className={s.faceSlot} aria-hidden="true">
      <Face
        name={look.name}
        {...(look.body ? { body: look.body } : {})}
        color={look.color ?? tokens.botPalette[0]}
        state={state}
        size={tokens.size.faceHomeRow}
        {...(botId ? { botId } : {})}
      />
    </span>
  );
}

const KIND_WORD: Record<NeedsItem["kind"], string> = {
  approval: copy.approvalKind,
  question: copy.questionKind,
  problem: copy.problemKind,
  review: copy.reviewKind,
};

function NeedsYou({ items, now, step }: { items: NeedsItem[]; now: number; step: number }) {
  const navigate = useNavigate();
  const looks = useBotLooks();
  const shown = useWithHandled(items);
  const first = useFirstIds(shown.map((x) => `${x.item.kind}:${x.item.id}`));
  const toInbox = (segment: "needs-you" | "updates") => { void navigate({ to: "/inbox/$segment", params: { segment } }); };
  if (shown.length === 0) {
    return (
      <EmptyState
        inline
        lead={<span className={s.calm} aria-hidden="true" />}
        title={copy.needsYou.empty}
        action={{ label: copy.needsYou.handled, onClick: () => { toInbox("updates"); } }}
      />
    );
  }
  const open = (it: NeedsItem) => {
    if (it.kind === "problem") {
      void navigate({ to: "/setup" });
      return;
    }
    if (it.kind === "review" || !it.botId) {
      toInbox("needs-you");
      return;
    }
    // Land on the card itself (?card=), in its chat or, for an ask with no chat, the bot's page.
    if (it.sessionId) void navigate({ to: "/team/$botId/s/$sessionId", params: { botId: it.botId, sessionId: it.sessionId }, search: { card: it.id } });
    else void navigate({ to: "/team/$botId", params: { botId: it.botId }, search: { card: it.id } });
  };
  return (
    <ul className={s.list} onKeyDown={moveInList}>
      <AnimatePresence initial={false}>
        {shown.map(({ item: it, handledUntil }, i) => {
          const look = it.botId ? looks[it.botId] : undefined;
          const key = `${it.kind}:${it.id}`;
          const sub = [
            look?.name,
            it.detail,
            it.at > 0 && it.kind !== "problem" ? ago(it.at, now) : undefined,
            it.expiresAt !== undefined ? copy.expiresIn(countdown(it.expiresAt, now, WHEN)) : undefined,
          ].filter((x): x is string => typeof x === "string" && x !== "");
          // Handled elsewhere (even on the phone): the row settles as a "Handled" pill, then goes.
          if (handledUntil !== undefined) {
            return (
              <Row key={key} index={i} step={step} first={first.has(key)}>
                <div className={s.row} data-handled="true">
                  <BotFace look={look} botId={it.botId} state="idle" />
                  <span className={s.words}>
                    <span className={s.title}>{it.text}</span>
                  </span>
                  <span className={s.end}>
                    <ReceiptPill tone="done" parts={[copy.needsYou.handledNow]} />
                  </span>
                </div>
              </Row>
            );
          }
          return (
            <Row key={key} index={i} step={step} first={first.has(key)}>
              <button type="button" data-row className={s.action} onClick={() => { open(it); }}>
                <BotFace look={look} botId={it.botId} state="approval" />
                <span className={s.words}>
                  <span className={s.title}>{it.text}</span>
                  {sub.length > 0 && <span className={s.sub}>{sub.join(" · ")}</span>}
                </span>
                <span className={s.end}>
                  <span className={s.kind}>{KIND_WORD[it.kind]}</span>
                  <span className={s.go}>{it.kind === "problem" ? copy.fix : it.kind === "review" ? copy.review : copy.open}</span>
                </span>
              </button>
            </Row>
          );
        })}
      </AnimatePresence>
    </ul>
  );
}

/** Needs you's way to everything waiting, on its header line (UI 16). */
function OpenInbox() {
  const navigate = useNavigate();
  return (
    <Button variant="quiet" className={s.headAction} onClick={() => { void navigate({ to: "/inbox/$segment", params: { segment: "needs-you" } }); }}>
      {pages.actions.openInbox}
    </Button>
  );
}

function Happening({ now, step }: { now: number; step: number }) {
  const jobs = useAppData((d) => d.jobs);
  const sessionBots = useAppData((d) => d.sessionBots);
  const looks = useBotLooks();
  const navigate = useNavigate();
  const ask = useUrlLayer("ask");
  const items = happeningItems(jobs);
  const first = useFirstIds(items.map((w) => w.id));
  if (items.length === 0) {
    return <EmptyState inline title={copy.happening.empty} action={{ label: pages.actions.giveTask, onClick: () => { ask.open(ask.value ?? ""); } }} />;
  }
  const open = (w: WorkItem) => {
    const bot = sessionBots[w.sessionId];
    if (bot && w.sessionId) void navigate({ to: "/team/$botId/s/$sessionId", params: { botId: bot, sessionId: w.sessionId } });
    else void navigate({ to: "/team" });
  };
  return (
    <ul className={s.list} onKeyDown={moveInList}>
      <AnimatePresence initial={false}>
      {items.map((w, i) => {
        const bot = sessionBots[w.sessionId];
        const waiting = w.state === "needs_input";
        return (
          <Row key={w.id} index={i} step={step} first={first.has(w.id)}>
            <button type="button" data-row className={s.action} onClick={() => { open(w); }}>
              <BotFace look={bot ? looks[bot] : undefined} botId={bot} state={waiting ? "approval" : "working"} />
              <span className={s.words}>
                <span className={s.title}>{w.title}</span>
                {waiting ? (
                  <span className={s.waiting} data-tone="waiting">
                    {copy.waitingFor}
                  </span>
                ) : (
                  w.status && (
                    <span className={s.sub}>
                      {w.state === "running" && <span className={s.live} aria-hidden="true" />}
                      {w.status}
                    </span>
                  )
                )}
              </span>
              <span className={s.when}>{ranFor(w.startedAt, now)}</span>
            </button>
          </Row>
        );
      })}
      </AnimatePresence>
    </ul>
  );
}

/** Coming up says nothing before Core has answered, and says so plainly when it couldn't (X9). */
function ComingUpBody({ coming, now, step }: { coming: ComingUp; now: number; step: number }) {
  const ask = useUrlLayer("ask");
  if (coming.status === "pending") {
    return (
      <Skeleton loading onRetry={coming.retry} lines={2}>
        {null}
      </Skeleton>
    );
  }
  if (coming.status === "error") {
    return <ErrorState what={copy.comingUp.failed} why={copy.comingUp.failedWhy} action={{ label: ui.retry, onClick: coming.retry }} />;
  }
  if (coming.items.length === 0) {
    return <EmptyState inline title={copy.comingUp.empty} action={{ label: copy.comingUp.setUp, onClick: () => { ask.open(copy.comingUp.setUpDraft); } }} />;
  }
  return <ComingUpList items={coming.items} now={now} step={step} />;
}

function ComingUpList({ items, now, step }: { items: Upcoming[]; now: number; step: number }) {
  const looks = useBotLooks();
  const navigate = useNavigate();
  const first = useFirstIds(items.map((u) => u.id));
  return (
    <ul className={s.list} onKeyDown={moveInList}>
      <AnimatePresence initial={false}>
      {items.map((u, i) => {
        const bot = u.botId || EXEC_BOT;
        const look = looks[bot];
        return (
          <Row key={u.id} index={i} step={step} first={first.has(u.id)}>
            <button type="button" data-row className={s.action} onClick={() => { void navigate({ to: "/team/$botId", params: { botId: bot } }); }}>
              <BotFace look={look} botId={bot} state="idle" />
              <span className={s.words}>
                <span className={s.title}>{u.name}</span>
                <span className={s.sub}>
                  <KindGlyph kind={u.kind} className={s.glyph} />
                  {[look?.name, kindLabel(u.kind)].filter(Boolean).join(" · ")}
                </span>
              </span>
              <time className={s.when} dateTime={new Date(u.at).toISOString()}>
                {countdown(u.at, now, WHEN)}
              </time>
            </button>
          </Row>
        );
      })}
      </AnimatePresence>
    </ul>
  );
}

/** The latest briefing (DESIGN §6.3 item 5): its title and when, with one way in, to the executive's chat. */
function BriefingCard({ now, delayStep }: { now: number; delayStep: number }) {
  const brief = useHomeSummary()?.briefing;
  const navigate = useNavigate();
  const reducedMotion = useReducedMotion();
  if (!brief) return null;
  return (
    <m.section
      className={shell.section}
      aria-label={copy.briefing.title}
      initial={enterFrom(reducedMotion)}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...reduced(motion.card, reducedMotion), delay: reducedMotion ? 0 : sectionDelay(delayStep) }}
    >
      <h2 className={shell.sectionTitle}>{copy.briefing.title}</h2>
      <div className={s.briefRow}>
        <span className={s.words}>
          <span className={s.title}>{brief.title ?? copy.briefing.title}</span>
          {brief.created !== undefined && <span className={s.sub}>{ago(brief.created, now)}</span>}
        </span>
        <Button
          variant="primary"
          onClick={() => { void navigate({ to: "/team/$botId", params: { botId: EXEC_BOT }, search: { card: `briefing:${String(brief.id)}` } }); }}
        >
          {copy.briefing.open}
        </Button>
      </div>
    </m.section>
  );
}
