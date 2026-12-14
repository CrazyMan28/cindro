/**
 * The places, as frames for M1 to fill (PLAN F09): each has its heading and one line saying
 * what will live here. Home is "Today" (BRIEF §3). A page claims nothing Core hasn't said (X9):
 * not connected, it says cindro-core isn't reachable with the one fix; connecting, it waits;
 * only once the stores are seeded do its sections speak. Every empty state has one next step.
 */
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { errors, pages, shell } from "../copy/strings";
import { useReadiness, useRetry } from "../services/services";
import { useNeedsYou, useRunningTasks } from "../shell/hooks";
import * as s from "../shell/shell.css";
import { useUrlLayer } from "../shell/urlLayer";
import { Button } from "../ui/Button";
import { EmptyState } from "../ui/EmptyState";
import { ErrorState } from "../ui/ErrorState";
import { Skeleton } from "../ui/Skeleton";

function Page({ title, lede, children }: { title: string; lede: string; children?: ReactNode }) {
  return (
    <div className={s.page}>
      <h1 className={s.h1}>{title}</h1>
      <p className={s.lede}>{lede}</p>
      {children && <div className={s.sections}>{children}</div>}
    </div>
  );
}

/** What Core said, or why there's nothing to say yet. */
function Ready({ children }: { children: ReactNode }) {
  const readiness = useReadiness();
  const retry = useRetry();
  const navigate = useNavigate();
  if (readiness === "none") {
    return (
      <ErrorState
        what={errors.offline.what}
        why={errors.offline.why}
        action={{ label: shell.connect, onClick: () => { void navigate({ to: "/connect" }); } }}
      />
    );
  }
  if (readiness === "offline") {
    return <ErrorState what={errors.offline.what} why={errors.offline.why} action={{ label: errors.offline.fix, onClick: retry }} />;
  }
  return (
    <Skeleton loading={readiness === "loading"} onRetry={retry}>
      {children}
    </Skeleton>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={s.section} aria-label={title}>
      <h2 className={s.sectionTitle}>{title}</h2>
      {children}
    </section>
  );
}

function useBackToToday() {
  const navigate = useNavigate();
  return { label: pages.actions.backToToday, onClick: () => { void navigate({ to: "/home" }); } };
}

function useAskAction(label: string = pages.actions.ask) {
  const ask = useUrlLayer("ask");
  return { label, onClick: () => { ask.open(ask.value ?? ""); } };
}

function HomeSections() {
  const waiting = useNeedsYou();
  const running = useRunningTasks();
  const navigate = useNavigate();
  const giveTask = useAskAction(pages.actions.giveTask);
  const { home } = pages;
  return (
    <>
      <Section title={home.needsYou.title}>
        <p className={s.sectionBody}>{waiting > 0 ? home.waiting(waiting) : home.needsYou.empty}</p>
        {waiting > 0 && (
          <Button className={s.sectionAction} onClick={() => { void navigate({ to: "/inbox/$segment", params: { segment: "needs-you" } }); }}>
            {pages.actions.openInbox}
          </Button>
        )}
      </Section>
      <Section title={home.happening.title}>
        <p className={s.sectionBody}>{running > 0 ? shell.working(running) : home.happening.empty}</p>
        {running === 0 && (
          <Button className={s.sectionAction} onClick={giveTask.onClick}>
            {giveTask.label}
          </Button>
        )}
      </Section>
      <Section title={home.comingUp.title}>
        <p className={s.sectionBody}>{home.comingUp.empty}</p>
      </Section>
    </>
  );
}

export function HomePage() {
  return (
    <Page title={pages.home.title} lede={pages.home.lede}>
      <Ready>
        <HomeSections />
      </Ready>
    </Page>
  );
}

function TeamEmpty() {
  return <EmptyState title={pages.team.empty.title} body={pages.team.empty.body} action={useAskAction()} />;
}

export function TeamPage() {
  return (
    <Page title={pages.team.title} lede={pages.team.lede}>
      <Ready>
        <TeamEmpty />
      </Ready>
    </Page>
  );
}

export function BotPage() {
  return <Page title={pages.bot.title} lede={pages.bot.lede} />;
}

export function ChatPage() {
  return <Page title={pages.chat.title} lede={pages.chat.lede} />;
}

export function TaskPage() {
  return <Page title={pages.task.title} lede={pages.task.lede} />;
}

const inboxRoute = getRouteApi("/inbox/$segment");
type Segment = keyof typeof pages.inbox.segments;

function InboxEmpty({ segment }: { segment: Segment }) {
  const waiting = useNeedsYou();
  const back = useBackToToday();
  const ask = useAskAction();
  if (segment === "needs-you" && waiting > 0) {
    return <EmptyState title={pages.home.waiting(waiting)} body={pages.inbox.waitingBody} action={ask} />;
  }
  return <EmptyState title={pages.inbox.empty[segment]} action={back} />;
}

export function InboxPage() {
  const { segment } = inboxRoute.useParams();
  const seg = segment as Segment;
  return (
    <Page title={pages.inbox.title} lede={pages.inbox.segments[seg]}>
      <Ready>
        <InboxEmpty segment={seg} />
      </Ready>
    </Page>
  );
}

export function SetupPage() {
  return <Page title={pages.setup.title} lede={pages.setup.lede} />;
}

/** Pairing itself is S01's; until then this page retries a link that's down and leads back. */
function ConnectActions() {
  const readiness = useReadiness();
  const retry = useRetry();
  const back = useBackToToday();
  return (
    <div className={s.actions}>
      {readiness === "offline" && (
        <Button variant="primary" onClick={retry}>
          {errors.offline.fix}
        </Button>
      )}
      <Button onClick={back.onClick}>{back.label}</Button>
    </div>
  );
}

export function ConnectPage() {
  return (
    <Page title={pages.connect.title} lede={pages.connect.lede}>
      <ConnectActions />
    </Page>
  );
}
