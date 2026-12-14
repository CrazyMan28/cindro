/**
 * Home's pure model (S02, BRIEF §3, FEATURES P.home-dashboard). Home.tsx and the activity rail
 * draw it; everything here is a plain function of Core's data and the clock.
 */
import { pages } from "../../copy/strings";
import { stagger } from "../../design/motion";
import type { OnboardingState, ScheduleRow } from "../../protocol/contractA/methods/home";
import { type Approval, approvalLive, type Job, type Question } from "../../store/ingest";
import { EXEC_BOT } from "../../store/selectors/activity";

/** The three parts of Today, in order (BRIEF §3). */
export const HOME_SECTIONS = ["needs-you", "happening", "coming-up"] as const;
export type HomeSection = (typeof HOME_SECTIONS)[number];

/** Each part enters one stagger step after the one above (MOTION §3). */
export const sectionDelay = (i: number): number => stagger(i);

export interface NeedsItem {
  kind: "approval" | "question";
  id: string;
  text: string;
  sessionId: string;
  /** The bot that asks: the session's bot, or the executive for an ask with no chat; undefined when unknown. */
  botId: string | undefined;
  /** When Core raised it (Core's clock), else when this app heard of it. */
  at: number;
  /** When an approval runs out (this app's clock). */
  expiresAt?: number;
}

const coreTime = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined);
const botFor = (sessionId: string, sessionBots: Readonly<Record<string, string>>): string | undefined =>
  sessionId === "" ? EXEC_BOT : sessionBots[sessionId];

/** Live approvals and open questions, oldest first by Core's created_at. */
export function needsYouItems(
  approvals: Record<string, Approval>,
  questions: Record<string, Question>,
  now: number,
  sessionBots: Readonly<Record<string, string>> = {},
): NeedsItem[] {
  const items: { item: NeedsItem; seen: number }[] = [];
  for (const a of Object.values(approvals)) {
    if (!approvalLive(a, now)) continue;
    const item: NeedsItem = {
      kind: "approval",
      id: a.approval_id,
      text: a.question,
      sessionId: a.session_id,
      botId: botFor(a.session_id, sessionBots),
      at: coreTime(a.created_at) ?? a.seenAt,
    };
    if (a.expiresAt !== undefined) item.expiresAt = a.expiresAt;
    items.push({ item, seen: a.seenAt });
  }
  for (const q of Object.values(questions)) {
    const item: NeedsItem = {
      kind: "question",
      id: q.question_id,
      text: q.question,
      sessionId: q.session_id,
      botId: botFor(q.session_id, sessionBots),
      at: coreTime(q.created_at) ?? q.seenAt,
    };
    items.push({ item, seen: q.seenAt });
  }
  return items.sort((x, y) => x.item.at - y.item.at || x.seen - y.seen).map((x) => x.item);
}

/** When the next live approval runs out, or undefined. */
export function nextExpiry(items: readonly NeedsItem[], now: number): number | undefined {
  let soonest: number | undefined;
  for (const i of items) if (i.expiresAt !== undefined && i.expiresAt >= now && (soonest === undefined || i.expiresAt < soonest)) soonest = i.expiresAt;
  return soonest;
}

export interface WorkItem {
  id: string;
  title: string;
  status: string;
  state: Job["state"];
  sessionId: string;
  /** When the work started: Core's `started`, else when this app saw it start. */
  startedAt: number;
}

const LIVE: ReadonlySet<Job["state"]> = new Set(["queued", "running", "needs_input"]);

/** Queued, running and waiting work, newest start first. */
export function happeningItems(jobs: Record<string, Job>): WorkItem[] {
  return Object.values(jobs)
    .filter((j) => LIVE.has(j.state))
    .map((j) => ({ id: j.id, title: j.title, status: j.status, state: j.state, sessionId: j.session_id, startedAt: coreTime(j.started) ?? j.since }))
    .sort((a, b) => b.startedAt - a.startedAt);
}

export interface Upcoming {
  id: string;
  name: string;
  kind: string;
  botId: string;
  at: number;
}

export const COMING_UP_MAX = 5;

/** Enabled rows with a future run, one per id, soonest first. */
export function comingUp(rows: readonly ScheduleRow[], now: number, max = COMING_UP_MAX): Upcoming[] {
  const byId = new Map<string, Upcoming>();
  for (const r of rows) {
    const at = r.next_run ?? 0;
    if (r.enabled === false || at <= now || byId.has(r.id)) continue;
    byId.set(r.id, { id: r.id, name: r.name ?? r.id, kind: r.kind ?? "", botId: r.bot_id ?? "", at });
  }
  return [...byId.values()].sort((x, y) => x.at - y.at).slice(0, max);
}

const copy = pages.home;
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** How a time a day or more ahead is written: the weekday within the week, with the date beyond. */
export interface WhenFormats {
  week: Intl.DateTimeFormat;
  far: Intl.DateTimeFormat;
}

/** The formats for this user's locale. */
export const whenFormats = (): WhenFormats => ({
  week: new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" }),
  far: new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }),
});

/** "in 12 min", "in 3 h 20 min", the weekday and time a day or more ahead, and the date too from 6 days on. */
export function countdown(at: number, now: number, fmt: WhenFormats): string {
  const ms = at - now;
  if (ms < MIN) return copy.soon;
  const mins = Math.ceil(ms / MIN);
  if (mins < 60) return copy.inMin(mins);
  if (ms >= 6 * DAY) return fmt.far.format(at);
  if (ms >= DAY) return fmt.week.format(at);
  const h = Math.floor(mins / 60);
  const m = mins - h * 60;
  return copy.inHours(h, m);
}

/** Setup objectives still open; null once setup is done or nothing is open. */
export function setupLeft(o: Pick<OnboardingState, "done" | "objectives"> | undefined): number | null {
  if (!o || o.done === true) return null;
  const open = Object.values(o.objectives ?? {}).filter((v) => v === "open").length;
  return open > 0 ? open : null;
}
