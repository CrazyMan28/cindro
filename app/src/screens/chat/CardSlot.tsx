/**
 * One card after a chat's rows (S06): an approval, a question, a ghost waiting for one, or the
 * receipt one collapsed into. It wires the pure cards to services/approvals.ts and opens the
 * approval sheet when Approve needs more than a tap.
 */
import type { ReactNode } from "react";
import { ApprovalCard } from "../../cards/ApprovalCard";
import { approvalReceipt } from "../../cards/approvalWords";
import { GhostApprovalCard, GhostQuestionCard } from "../../cards/GhostCards";
import { QuestionCard } from "../../cards/QuestionCard";
import { cards } from "../../copy/strings";
import { type ChatCard, phoneCanSign, useAnswerQuestion, useApprovalActions, useApprovalFlow, usePinStatus } from "../../services/approvals";
import { useRowPulse } from "../../services/inbox";
import { useUrlLayer } from "../../shell/urlLayer";
import { pulseRing } from "../../ui/ui.css";
import type { Approval, Question } from "../../store/ingest";
import { ReceiptPill } from "../../ui/ReceiptPill";

export function CardSlot({ card, botName, detail }: { card: ChatCard; botName: string; detail: string }) {
  const level = detail === "detailed" ? "detailed" : "simple";
  switch (card.kind) {
    case "approval":
      return <Marked rowKey={`approval:${card.approval.approval_id}`}><LiveApproval approval={card.approval} botName={botName} detail={level} /></Marked>;
    case "ghost-approval":
      return <GhostApprovalCard botName={botName} label={typeof card.action.label === "string" ? card.action.label : ""} />;
    case "approval-receipt": {
      const r = approvalReceipt(card.resolved, card.mine);
      return <ReceiptPill tone={r.tone} parts={r.parts} />;
    }
    case "rules-receipt":
      return <ReceiptPill tone="done" parts={[cards.receipt.rules]} />;
    case "question":
      return <Marked rowKey={`question:${card.question.question_id}`}><LiveQuestion question={card.question} botName={botName} /></Marked>;
    case "ghost-question":
      return <GhostQuestionCard botName={botName} title={card.job.title} />;
    case "question-receipt":
      return card.answer !== undefined
        ? <ReceiptPill tone="done" parts={[cards.receipt.answered(card.answer)]} />
        : <ReceiptPill tone="done" parts={[cards.receipt.answeredElsewhere]} />;
  }
}

/** A card the Inbox sent you to (`?row=`): scrolled to and marked with the #10 ring. */
function Marked({ rowKey, children }: { rowKey: string; children: ReactNode }) {
  const { pulse, ref } = useRowPulse(rowKey);
  return <div ref={ref} className={pulseRing} data-row={rowKey} data-pulse={pulse ? "true" : "false"}>{children}</div>;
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
