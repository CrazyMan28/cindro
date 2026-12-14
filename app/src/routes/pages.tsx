/**
 * The places, as frames for M1 to fill (PLAN F09): each has its heading and one line saying
 * what will live here. Home is "Today" (BRIEF §3). A page claims nothing Core hasn't said (X9):
 * not connected, it says cindro-core isn't reachable with the one fix; connecting, it waits;
 * only once the stores are seeded do its sections speak. Every empty state has one next step.
 */
import { useNavigate, useParams } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { errors, pages, shell } from "../copy/strings";
import { useReadiness, useRetry } from "../services/services";
import * as s from "../shell/shell.css";
import { Stage } from "../screens/stage/Stage";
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

/** What Core said, or why there's nothing to say yet. */
export function Ready({ children }: { children: ReactNode }) {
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

export function TaskPage() {
  const { botId, kind } = useParams({ strict: false });
  if (botId && (kind === "computer" || kind === "code" || kind === "browser" || kind === "canvas" || kind === "app")) return <Stage key={botId} botId={botId} kind={kind} />;
  return <Page title={pages.task.title} lede={pages.task.lede} />;
}


/** Pairing itself is S01's; until then this page retries a link that's down and leads back. */
