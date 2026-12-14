/** Plain words for approval cards and receipts (S06). Pure helpers, shared by the cards and the sheet. */
import { cards } from "../copy/strings";
import type { Mine } from "../services/approvals";
import type { Approval, Resolved } from "../store/ingest";
import type { ReceiptTone } from "../ui/ReceiptPill";

const SCOPES = ["once", "task", "standing"] as const;
export type Scope = (typeof SCOPES)[number];

/** The scopes Core offers for this approval, in a fixed order; "once" when it says none. */
export function offeredScopes(a: Pick<Approval, "challenge">): Scope[] {
  const offered = a.challenge?.scopes ?? [];
  const list = SCOPES.filter((k) => offered.includes(k));
  return list.length > 0 ? list : ["once"];
}

export type Risk = "low" | "medium" | "high";
/** Core's risk in three plain levels; nothing for a level it doesn't send. */
export function riskLevel(r: string | undefined): Risk | undefined {
  switch (r) {
    case "low":
      return "low";
    case "medium":
      return "medium";
    case "high":
    case "critical":
      return "high";
    default:
      return undefined;
  }
}

const kindOf = (a: { kind?: string | undefined; approval_kind?: unknown }): string =>
  a.kind ?? (typeof a.approval_kind === "string" ? a.approval_kind : "");

/** A standing order: Cindro starts the work on its own each time it is due. */
export const isStandingOrder = (a: { kind?: string | undefined; approval_kind?: unknown }): boolean => kindOf(a) === "standing_order";

/**
 * "If you approve…" for a standing order (what approving starts, in words), or undefined: for
 * other asks Core's Why and its safer way already say it, and Core sends no plain line for it.
 */
export function approveLine(a: { kind?: string | undefined; approval_kind?: unknown }, botName: string): string | undefined {
  return isStandingOrder(a) ? cards.approval.standing(botName) : undefined;
}

const MIN_PER_HOUR = 60;
const MIN_PER_DAY = 1440;

/** Core's "every 1440 min" in plain words: every day, every 2 hours, every 45 minutes. */
export function everyWords(min: number): string {
  const e = cards.every;
  if (min === MIN_PER_DAY) return e.day;
  if (min % MIN_PER_DAY === 0) return e.days(min / MIN_PER_DAY);
  if (min === MIN_PER_HOUR) return e.hour;
  if (min % MIN_PER_HOUR === 0) return e.hours(min / MIN_PER_HOUR);
  return e.minutes(min);
}

/** Core's question with its machine-ish parts in plain words ("every 1440 min" → "every day"). */
export function plainQuestion(q: string): string {
  return q.replace(/\bevery (\d+) min\b/g, (_, n: string) => everyWords(Number(n)));
}

const SUBJECT_MAX = 40;

/** A short subject for a receipt: a quoted title in Core's question, or its start. */
export function receiptSubject(question: string): string {
  const quoted = /[“"]([^”"]{1,80})[”"]/.exec(question)?.[1];
  const base = (quoted ?? plainQuestion(question)).trim().replace(/[?.!:]+$/, "");
  return base.length > SUBJECT_MAX ? `${base.slice(0, SUBJECT_MAX - 1).trimEnd()}…` : base;
}

const TIME = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
export const clock = (t: number): string => TIME.format(t);

export interface ReceiptWords {
  tone: ReceiptTone;
  parts: string[];
  /** Core approved it but couldn't apply it: its error. */
  error?: string | undefined;
  /** Core's warning: it approved once, as it couldn't keep the grant. */
  note?: string | undefined;
}

/** Whether a resolve is this app's own answer (sent from here, or passed to the phone from here). */
function isMine(r: Resolved, mine: Mine | undefined): mine is Mine {
  if (!mine || mine.decision !== r.decision) return false;
  return r.by === "admin" || (mine.phone === true && r.by.startsWith("device:"));
}

/** The receipt a resolved approval collapses into: what happened, to what, and when. */
export function approvalReceipt(r: Resolved, mine: Mine | undefined): ReceiptWords {
  const w = cards.receipt;
  const subject = r.question ? [receiptSubject(r.question)] : [];
  const at = clock(r.at);
  if (r.decision === "cancelled") return { tone: "withdrawn", parts: [r.by === "policy" ? w.withdrawn : w.cancelled, ...subject] };
  if (r.decision === "expired" || r.decision === "timeout") return { tone: "withdrawn", parts: [w.expired, ...subject] };
  if (r.decision === "deny" && r.by === "" && r.note === "emergency stop") return { tone: "denied", parts: [w.stoppedBy, ...subject] };
  if (isMine(r, mine)) {
    const phone = mine.phone === true && r.by.startsWith("device:") ? [w.onPhone] : [];
    if (r.decision === "deny") return { tone: "denied", parts: [w.denied, ...phone, ...subject, at] };
    if (r.apply_error) return { tone: "failed", parts: [w.notApplied, ...subject], error: r.apply_error };
    const s = r.scope ?? mine.scope;
    const scope: "once" | "task" | "standing" = s === "task" || s === "standing" ? s : "once";
    return { tone: "done", parts: [w.approved[scope], ...phone, ...subject, at], ...(r.warning ? { note: r.warning } : {}) };
  }
  if (r.apply_error && r.decision === "allow") return { tone: "failed", parts: [w.notApplied, ...subject], error: r.apply_error };
  return { tone: r.decision === "deny" ? "denied" : "done", parts: [w.elsewhere, ...subject] };
}

/** A refusal's words and its one fix (FEATURES X3; BRIEF §4 no dead ends). */
export type RefusalFix = "retry" | "once" | "refresh" | "pair" | "none";
export function refusal(code: string): { text: string; fix: RefusalFix } {
  const r = cards.refused;
  switch (code) {
    case "grant_unavailable":
      return { text: r.onlyOnce, fix: "once" };
    case "bad_request":
      return { text: r.notOffered, fix: "once" };
    case "emergency_stopped":
      return { text: r.stopped, fix: "retry" };
    case "stale":
    case "action_changed":
      return { text: r.changed, fix: "refresh" };
    case "no_session":
    case "expired":
      return { text: r.gone, fix: "refresh" };
    case "store_error":
      return { text: r.notSaved, fix: "retry" };
    case "independent_authorization_required":
      return { text: r.noApprover, fix: "pair" };
    case "pin_waits":
      return { text: r.pinWaits, fix: "none" };
    case "pin_exists":
      return { text: r.pinExists, fix: "none" };
    default:
      return { text: r.failed, fix: "retry" };
  }
}
