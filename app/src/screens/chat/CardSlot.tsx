/**
 * One card after a chat's rows (S06): an approval, a question, a ghost waiting for one, or the
 * receipt one collapsed into. It wires the pure cards to services/approvals.ts and opens the
 * approval sheet when Approve needs more than a tap.
 */
import { ApprovalCard } from "../../cards/ApprovalCard";
import { approvalReceipt } from "../../cards/approvalWords";
import { GhostApprovalCard, GhostQuestionCard } from "../../cards/GhostCards";
import { JobCard } from "../../cards/JobCard";
import { QuestionCard } from "../../cards/QuestionCard";
import { cards } from "../../copy/strings";
import { type ChatCard, phoneCanSign, useAnswerQuestion, useApprovalActions, useApprovalFlow, usePinStatus } from "../../services/approvals";
import { useUrlLayer } from "../../shell/urlLayer";
import type { Approval, Question } from "../../store/ingest";
import type { JobItem } from "./thread";
import { ReceiptPill } from "../../ui/ReceiptPill";

export function CardSlot({ card, botName, detail, sid }: { card: ChatCard; botName: string; detail: string; sid?: string | undefined }) {
  const level = detail === "detailed" ? "detailed" : "simple";
  switch (card.kind) {
    case "approval":
      return <LiveApproval approval={card.approval} botName={botName} detail={level} />;
    case "ghost-approval":
      return <GhostApprovalCard botName={botName} label={typeof card.action.label === "string" ? card.action.label : ""} />;
    case "approval-receipt": {
      const r = approvalReceipt(card.resolved, card.mine);
      return <ReceiptPill tone={r.tone} parts={r.parts} />;
    }
    case "rules-receipt":
      return <ReceiptPill tone="done" parts={[cards.receipt.rules]} />;
    case "question":
      return <LiveQuestion question={card.question} botName={botName} />;
    case "ghost-question":
      return <GhostQuestionCard botName={botName} title={card.job.title} />;
    case "job":
      return <JobCard item={orphanItem(card.key, card.job.title)} jobId={card.job.id} detail={detail} sid={sid} />;
    case "question-receipt":
      return card.answer !== undefined
        ? <ReceiptPill tone="done" parts={[cards.receipt.answered(card.answer)]} />
        : <ReceiptPill tone="done" parts={[cards.receipt.answeredElsewhere]} />;
  }
}

function LiveApproval({ approval, botName, detail }: { approval: Approval; botName: string; detail: "simple" | "detailed" }) {
  const flow = useApprovalFlow(approval.approval_id);
  const actions = useApprovalActions(approval);
  const pin = usePinStatus();
  const sheet = useUrlLayer("approval");
  const open = (r: "sheet" | undefined) => {
    if (r === "sheet") sheet.open(approval.approval_id);
  };
  return (
    <ApprovalCard
      approval={approval}
      botName={botName}
      detail={detail}
      flow={flow}
      phoneHasKeys={phoneCanSign(pin)}
      onApprove={(scope) => { void actions.approve(scope).then(open); }}
      onDeny={(note) => { void actions.deny(note).then(open); }}
    />
  );
}

function LiveQuestion({ question, botName }: { question: Question; botName: string }) {
  const q = useAnswerQuestion(question.question_id);
  return <QuestionCard question={question} botName={botName} busy={q.busy} failed={q.failed} onAnswer={q.answer} />;
}

/** A job card for a job whose `start_job` row isn't loaded: Core made it, so it is no ghost. */
function orphanItem(key: string, title: string): JobItem {
  return { type: "job", key, seq: -1, callId: key, title, jobId: undefined, failed: false, reason: undefined, ended: false, at: 0, coding: true };
}
