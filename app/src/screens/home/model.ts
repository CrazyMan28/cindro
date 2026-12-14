/**
 * Home's pure model (S02, BRIEF §3, FEATURES P.home-dashboard). Home.tsx and the activity rail
 * draw it; everything here is a plain function of Core's data and the clock.
 */
import { pages } from "../../copy/strings";
import { stagger } from "../../design/motion";
import type { OnboardingState, ScheduleRow } from "../../protocol/contractA/methods/home";
import { type Approval, approvalLive, type Job, type Question } from "../../store/ingest";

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
  at: number;
}

/** Live approvals and open questions, oldest first. */
export function needsYouItems(approvals: Record<string, Approval>, questions: Record<string, Question>, now: number): NeedsItem[] {
  const items: NeedsItem[] = [];
  for (const a of Object.values(approvals)) {
    // A worker's ask shows in its bot's chat (Core's chat_session_id), not the worker's session.
    if (approvalLive(a, now)) items.push({ kind: "approval", id: a.approval_id, text: a.question, sessionId: a.chat_session_id ?? a.session_id, at: a.seenAt });
  }
  for (const q of Object.values(questions)) {
    items.push({ kind: "question", id: q.question_id, text: q.question, sessionId: q.session_id, at: q.seenAt });
  }
  return items.sort((x, y) => x.at - y.at);
}

export interface WorkItem {
  id: string;
  title: string;
  status: string;
  state: Job["state"];
  sessionId: string;
  since: number;
}

const LIVE: ReadonlySet<Job["state"]> = new Set(["queued", "running", "needs_input"]);

/** Queued, running and waiting work, newest start first. */
export function happeningItems(jobs: Record<string, Job>): WorkItem[] {
  return Object.values(jobs)
    .filter((j) => LIVE.has(j.state))
    .sort((a, b) => b.since - a.since)
    .map((j) => ({ id: j.id, title: j.title, status: j.status, state: j.state, sessionId: j.session_id, since: j.since }));
}

export interface Upcoming {
  id: string;
  name: string;
  kind: string;
  botId: string;
  at: number;
}

export const COMING_UP_MAX = 5;

/** Enabled rows with a future run, merged by id across the lists, soonest first. */
export function comingUp(a: readonly ScheduleRow[], b: readonly ScheduleRow[], now: number, max = COMING_UP_MAX): Upcoming[] {
  const byId = new Map<string, Upcoming>();
  for (const r of [...a, ...b]) {
    const at = r.next_run ?? 0;
    if (r.enabled === false || at <= now || byId.has(r.id)) continue;
    byId.set(r.id, { id: r.id, name: r.name ?? r.id, kind: r.kind ?? "", botId: r.bot_id ?? "", at });
  }
  return [...byId.values()].sort((x, y) => x.at - y.at).slice(0, max);
}

const copy = pages.home;
const MIN = 60_000;
const HOUR = 60 * MIN;

/** "in 12 min", "in 3 h 20 min", then the weekday and time a day or more ahead. */
export function countdown(at: number, now: number, fmt: Intl.DateTimeFormat): string {
  const ms = at - now;
  if (ms < MIN) return copy.soon;
  const mins = Math.ceil(ms / MIN);
  if (mins < 60) return copy.inMin(mins);
  if (ms >= 24 * HOUR) return fmt.format(at);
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
