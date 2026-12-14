/**
 * Home's pure model (S02, BRIEF §3, FEATURES P.home-dashboard). Home.tsx and the activity rail
 * draw it; everything here is a plain function of Core's data and the clock.
 */
import { pages } from "../../copy/strings";
import { stagger } from "../../design/motion";
import { tokens } from "../../design/tokens";
import type { OnboardingState, Proposal, ScheduleRow } from "../../protocol/contractA/methods/home";
import { type Approval, approvalLive, type Job, type Question } from "../../store/ingest";
import { EXEC_BOT } from "../../store/selectors/activity";

/** The three parts of Today, in order (BRIEF §3). */
export const HOME_SECTIONS = ["needs-you", "happening", "coming-up"] as const;
export type HomeSection = (typeof HOME_SECTIONS)[number];

/** Each part enters one stagger step after the one above (MOTION §3). */
export const sectionDelay = (i: number): number => stagger(i);

/** On first appearance a row follows its card by one stagger step per row, at most eight (MOTION §2). */
export const rowDelay = (step: number, i: number): number => sectionDelay(step) + stagger(i);

/**
 * The parts in the order they show: Needs you leads while something waits; when nothing does it
 * shrinks to one calm line below Happening now (UI review 8).
 */
export function homeOrder(waiting: number): HomeSection[] {
  return waiting > 0 ? [...HOME_SECTIONS] : ["happening", "needs-you", "coming-up"];
}

/** Where a part or row enters from: a small rise, or (reduced motion) only a fade (MOTION §2). */
export function enterFrom(reducedMotion: boolean): { opacity: number; y?: number } {
  return reducedMotion ? { opacity: 0 } : { opacity: 0, y: tokens.motion.rise };
}

export interface NeedsItem {
  /** approval and question come from the stores; problem (a broken sign-in) and review (a suggestion) from Core's reads. */
  kind: "approval" | "question" | "problem" | "review";
  id: string;
  text: string;
  sessionId: string;
  /** The bot that asks: the session's bot, or the executive for an ask with no chat; undefined when unknown. */
  botId: string | undefined;
  /** When Core raised it (Core's clock), else when this app heard of it. */
  at: number;
  /** When an approval runs out (this app's clock). */
  expiresAt?: number;
  /** A problem's exact error, in Core's words. */
  detail?: string;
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
    // A worker's ask shows in its bot's chat (Core's chat_session_id), not the worker's session (S06).
    const chat = a.chat_session_id ?? a.session_id;
    const item: NeedsItem = {
      kind: "approval",
      id: a.approval_id,
      text: a.question,
      sessionId: chat,
      botId: botFor(chat, sessionBots),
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

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() !== "" ? v.trim() : undefined);

/** A sign-in's plain name: "codex" is ChatGPT, "api:openai" is OpenAI. */
function signInName(key: string): string {
  const known = copy.signIns[key];
  if (known) return known;
  const bare = key.startsWith("api:") ? key.slice(4) : key;
  return bare.charAt(0).toUpperCase() + bare.slice(1);
}

/** Broken sign-ins from `auth.health`: each one Core knows is broken (never an `unknown` one), with its exact error. */
export function problemItems(health: Record<string, unknown> | undefined): NeedsItem[] {
  const items: NeedsItem[] = [];
  for (const [key, v] of Object.entries(health ?? {})) {
    if (!isObj(v) || v.ok !== false || v.unknown === true) continue;
    const item: NeedsItem = { kind: "problem", id: `auth:${key}`, text: copy.signIn(signInName(key)), sessionId: "", botId: undefined, at: 0 };
    const detail = text(v.detail);
    if (detail) item.detail = detail;
    items.push(item);
  }
  return items;
}

/** Suggestions still pending review (`home.summary.proposals`): what a bot wants to remember, add or put in the calendar. */
export function reviewItems(proposals: readonly Proposal[]): NeedsItem[] {
  return proposals
    .filter((p) => (p.state ?? "pending") === "pending")
    .map((p) => {
      const payload = p.payload ?? {};
      const label = p.kind === "memory" ? text(payload.text) : p.kind === "skill" ? text(payload.name) : text(payload.summary);
      const said = label === undefined ? copy.suggestion : p.kind === "memory" ? copy.remember(label) : p.kind === "skill" ? copy.addSkill(label) : copy.addEvent(label);
      const by = text(p.by);
      return { kind: "review" as const, id: `review:${String(p.id)}`, text: said, sessionId: p.session_id ?? "", botId: by && by !== "?" ? by : undefined, at: p.created ?? 0 };
    });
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

export type ComingKind = keyof typeof copy.kinds;

/** Core's briefing, recap and prep rows by name; every other row is a routine (the glossary's word for Core's schedules). */
export function kindOf(kind: string): ComingKind {
  return kind === "briefing" || kind === "recap" || kind === "prep" ? kind : "routine";
}

/** "Briefing", "Recap", "Prep" or "Routine". */
export function kindLabel(kind: string): string {
  return copy.kinds[kindOf(kind)];
}

/** The greeting for an hour of the local day. */
export function greeting(hour: number): string {
  if (hour >= 5 && hour < 12) return copy.morning;
  if (hour >= 12 && hour < 18) return copy.afternoon;
  return copy.evening;
}

/** "just now", "4 min ago", "2 h ago", "3 days ago". */
export function ago(at: number, now: number): string {
  const min = Math.floor((now - at) / MIN);
  if (min < 1) return copy.justNow;
  if (min < 60) return copy.minAgo(min);
  const h = Math.floor(min / 60);
  return h < 24 ? copy.hoursAgo(h) : copy.daysAgo(Math.floor(h / 24));
}

/** How long work has run, in whole minutes ("for 6 min", "for 1 h 5 min"). */
export const ranFor = (startedAt: number, now: number): string => copy.forTime(Math.max(0, Math.floor((now - startedAt) / MIN)));

/** The live line under the greeting: what needs you, what runs, what's next; parts that are zero are left out. */
export function summaryLine(waiting: number, running: number, next: { name: string; at: number } | undefined, now: number, fmt: WhenFormats): string {
  const parts: string[] = [];
  if (waiting > 0) parts.push(copy.waiting(waiting));
  if (running > 0) parts.push(copy.running(running));
  if (next) parts.push(copy.next(next.name, countdown(next.at, now, fmt)));
  return parts.length > 0 ? parts.join(" · ") : copy.allQuiet;
}

/** Setup objectives done (addressed or skipped) out of all; null before Core has said or once done. */
export function setupProgress(o: Pick<OnboardingState, "done" | "objectives"> | undefined): { done: number; total: number } | null {
  if (!o) return null;
  const all = Object.values(o.objectives ?? {});
  return { done: all.filter((v) => v !== "open").length, total: all.length };
}

/** Setup objectives still open; null once setup is done or nothing is open. */
export function setupLeft(o: Pick<OnboardingState, "done" | "objectives"> | undefined): number | null {
  if (!o || o.done === true) return null;
  const open = Object.values(o.objectives ?? {}).filter((v) => v === "open").length;
  return open > 0 ? open : null;
}

/** A Needs you row as shown: live, or handled (elsewhere, even on the phone) and settling out. */
export interface Shown {
  item: NeedsItem;
  /** Set while a resolved ask shows "Handled" (this app's clock); it leaves at this time. */
  handledUntil?: number;
}

const HELD: ReadonlySet<NeedsItem["kind"]> = new Set(["approval", "question"]);
const shownKey = (it: NeedsItem) => `${it.kind}:${it.id}`;

/**
 * The rows to show after `next` arrives (MOTION §3.8): a resolved approval or question keeps its
 * place as handled for `hold`, then goes. One that ran out, a fixed problem or a reviewed
 * suggestion simply goes; an ask that comes back is live again.
 */
export function withHandled(prev: readonly Shown[], next: readonly NeedsItem[], now: number, hold: number): Shown[] {
  const live = new Set(next.map(shownKey));
  const out: Shown[] = next.map((item) => ({ item }));
  prev.forEach((s, i) => {
    if (live.has(shownKey(s.item))) return;
    const ranOut = s.item.expiresAt !== undefined && s.item.expiresAt <= now;
    const until = s.handledUntil ?? (HELD.has(s.item.kind) && !ranOut ? now + hold : undefined);
    if (until === undefined || until <= now) return;
    out.splice(Math.min(i, out.length), 0, { item: s.item, handledUntil: until });
  });
  return out;
}
