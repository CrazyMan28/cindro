/**
 * The places, as frames for M1 to fill (PLAN F09): each has its heading and one line saying
 * what will live here. Home is "Today" (BRIEF §3). A page claims nothing Core hasn't said (X9):
 * not connected, it says cindro-core isn't reachable with the one fix; connecting, it waits;
 * only once the stores are seeded do its sections speak. Every empty state has one next step.
 */
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { errors, freshness, pages, shell, ui } from "../copy/strings";
import { useMinuteNow } from "../services/home";
import { useReadiness, useRetry } from "../services/services";
import { fromAgo } from "../query/persist";
import { useNeedsYou } from "../shell/hooks";
import * as s from "../shell/shell.css";
import { useUrlLayer } from "../shell/urlLayer";
import { EmptyState } from "../ui/EmptyState";
import { ErrorState } from "../ui/ErrorState";
import { Skeleton } from "../ui/Skeleton";

export function Page({ title, lede, children }: { title: string; lede: string; children?: ReactNode }) {
  return (
    <div className={s.page}>
      <h1 className={s.h1}>{title}</h1>
      <p className={s.lede}>{lede}</p>
      {children && <div className={s.sections}>{children}</div>}
    </div>
  );
}

/** Offline over a view loaded before: kept, with how old it is and Retry (MOTION §5). */
function OfflineNote({ updatedAt, retry }: { updatedAt: number; retry: () => void }) {
  const now = useMinuteNow();
  return (
    <p className={s.staleNote} role="status">
      <span>{freshness.offline(fromAgo(updatedAt, now))}</span>
      <button type="button" className={s.staleRetry} onClick={retry}>{ui.retry}</button>
    </p>
  );
}

/**
 * What Core said, or why there's nothing to say yet. A page that already holds what Core said
 * (`kept`) keeps showing it while offline or reconnecting, marked with its age, instead of
 * throwing it away; its controls that change Core check readiness themselves. `offline` shows
 * under the alert while Core is away: only what was saved from Core, labelled with its age
 * (Home's Coming up).
 */
export function Ready({ children, kept, offline }: { children: ReactNode; kept?: { updatedAt: number } | undefined; offline?: ReactNode }) {
  const readiness = useReadiness();
  const retry = useRetry();
  const navigate = useNavigate();
  if (kept && (readiness === "offline" || readiness === "loading")) {
    return (
      <>
        {readiness === "offline" && <OfflineNote updatedAt={kept.updatedAt} retry={retry} />}
        {children}
      </>
    );
  }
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
    return (
      <>
        <ErrorState what={errors.offline.what} why={errors.offline.why} action={{ label: errors.offline.fix, onClick: retry }} />
        {offline}
      </>
    );
  }
  return (
    <Skeleton loading={readiness === "loading"} onRetry={retry}>
      {children}
    </Skeleton>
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
