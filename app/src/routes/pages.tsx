/**
 * The places, as frames for M1 to fill (PLAN F09): each has its heading and one line saying
 * what will live here. Home is "Today" (BRIEF §3).
 */
import { getRouteApi } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { pages } from "../copy/strings";
import * as s from "../shell/shell.css";

function Page({ title, lede, children }: { title: string; lede: string; children?: ReactNode }) {
  return (
    <div className={s.page}>
      <h1 className={s.h1}>{title}</h1>
      <p className={s.lede}>{lede}</p>
      {children}
    </div>
  );
}

export function HomePage() {
  return (
    <Page title={pages.home.title} lede={pages.home.lede}>
      {pages.home.sections.map((sec) => (
        <section key={sec.title} className={s.section} aria-label={sec.title}>
          <h2 className={s.sectionTitle}>{sec.title}</h2>
          <p className={s.sectionEmpty}>{sec.empty}</p>
        </section>
      ))}
    </Page>
  );
}

export function TeamPage() {
  return <Page title={pages.team.title} lede={pages.team.lede} />;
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

export function InboxPage() {
  const { segment } = inboxRoute.useParams();
  return <Page title={pages.inbox.title} lede={pages.inbox.segments[segment as keyof typeof pages.inbox.segments]} />;
}

export function SetupPage() {
  return <Page title={pages.setup.title} lede={pages.setup.lede} />;
}

export function ConnectPage() {
  return <Page title={pages.connect.title} lede={pages.connect.lede} />;
}
