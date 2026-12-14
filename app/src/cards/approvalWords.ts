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

/** "If you approve…": what happens next, in words. */
export function approveLine(a: { kind?: string | undefined; approval_kind?: unknown }, botName: string): string {
  const kind = a.kind ?? (typeof a.approval_kind === "string" ? a.approval_kind : "");
  return kind === "standing_order" ? cards.approval.standing(botName) : cards.approval.proceeds(botName);
}

const TIME = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
export const clock = (t: number): string => TIME.format(t);

/** The receipt a resolved approval collapses into. */
export function approvalReceipt(r: Resolved, mine: Mine | undefined): { tone: ReceiptTone; parts: string[] } {
  const w = cards.receipt;
  if (r.decision === "cancelled") return { tone: "stopped", parts: [r.by === "policy" ? w.withdrawn : w.cancelled] };
  if (r.decision === "expired" || r.decision === "timeout") return { tone: "stopped", parts: [w.expired] };
  if (mine && r.decision === "allow") {
    const scope = mine.scope === "task" || mine.scope === "standing" ? mine.scope : "once";
    return { tone: "done", parts: [w.approved[scope], clock(r.at)] };
  }
  if (mine && r.decision === "deny") return { tone: "stopped", parts: [w.denied, clock(r.at)] };
  return { tone: r.decision === "deny" ? "stopped" : "done", parts: [w.elsewhere] };
}
