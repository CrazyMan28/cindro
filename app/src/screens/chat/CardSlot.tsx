/**
 * One card in a chat (S06): an approval, a question, a ghost waiting for one, or the receipt one
 * collapsed into. It wires the pure cards to services/approvals.ts, opens the approval sheet when
 * Approve needs more than a tap, and moves them: a card enters once, a ghost fills in place, and
 * an answered card folds into its receipt (MOTION §3.4).
 */
import { AnimatePresence, motion as m } from "motion/react";
import { type ReactNode, useEffect, useState } from "react";
import { ApprovalCard } from "../../cards/ApprovalCard";
import { approvalReceipt, type RefusalFix } from "../../cards/approvalWords";
import * as cs from "../../cards/cards.css";
import { GhostApprovalCard, GhostQuestionCard } from "../../cards/GhostCards";
import { JobCard } from "../../cards/JobCard";
import { QuestionCard } from "../../cards/QuestionCard";
import { cards } from "../../copy/strings";
import { motion, reduced } from "../../design/motion";
import { tokens } from "../../design/tokens";
import { type ChatCard, phoneCanSign, useAnswerQuestion, useApprovalActions, useApprovalFlow, usePinStatus } from "../../services/approvals";
import { useRowPulse } from "../../services/inbox";
import { useUrlLayer } from "../../shell/urlLayer";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { pulseRing } from "../../ui/ui.css";
import type { Approval, Question } from "../../store/ingest";
import type { JobItem } from "./thread";
import { ReceiptPill } from "../../ui/ReceiptPill";
import * as s from "./chat.css";

/** Keys already drawn once: scrolling a card back into view doesn't play its entrance again. */
const entered = new Set<string>();

type Stage = "ghost" | "live" | "receipt";
const stageOf = (c: ChatCard): Stage =>
  c.kind === "ghost-approval" || c.kind === "ghost-question" ? "ghost" : c.kind === "approval" || c.kind === "question" || c.kind === "job" ? "live" : "receipt";

export function CardSlot({ card, botName, detail, face, sid }: { card: ChatCard; botName: string; detail: string; face?: ReactNode; sid?: string | undefined }) {
  const rm = useReducedMotion();
  const stage = stageOf(card);
  const [first] = useState(() => !entered.has(card.key));
  useEffect(() => { entered.add(card.key); }, [card.key]);
  const denied = card.kind === "approval-receipt" && card.resolved.decision === "deny";
  const move = reduced(motion.card, rm);
  return (
    // The leaving stage and the arriving one share one grid cell while they cross (never "pop" mode:
    // it positions the leaving child with an inline <style>, which the strict CSP blocks).
    <div className={s.cardStack}>
      <AnimatePresence initial={first}>
        <m.div
          key={stage}
          className={s.cardStage}
          data-stage={stage}
          initial={rm ? { opacity: 0 } : stage === "receipt" ? { opacity: 0, scale: tokens.motion.approveSquish } : { opacity: 0, y: tokens.motion.nudge * 4, scale: tokens.motion.approveSquish }}
          animate={{ opacity: 1, y: 0, x: 0, scale: 1 }}
          // An answered card folds away: a yes squishes into its pill, a no slides off.
          exit={rm ? { opacity: 0 } : denied ? { opacity: 0, x: -tokens.motion.nudge * 12 } : { opacity: 0, scale: tokens.motion.approveSquish }}
          transition={stage === "receipt" ? reduced(motion.land, rm) : move}
        >
          <Card card={card} botName={botName} detail={detail} face={face} sid={sid} />
        </m.div>
      </AnimatePresence>
    </div>
  );
}

function Card({ card, botName, detail, face, sid }: { card: ChatCard; botName: string; detail: string; face?: ReactNode; sid?: string | undefined }) {
  const level = detail === "detailed" ? "detailed" : "simple";
  switch (card.kind) {
    case "approval":
      return <Marked rowKey={`approval:${card.approval.approval_id}`}><LiveApproval approval={card.approval} botName={botName} detail={level} face={face} /></Marked>;
    case "ghost-approval":
      return <GhostApprovalCard botName={botName} label={typeof card.action.label === "string" ? card.action.label : ""} face={face} />;
    case "approval-receipt": {
      const r = approvalReceipt(card.resolved, card.mine);
      return (
        <div className={cs.receipt}>
          <ReceiptPill tone={r.tone} parts={r.parts} />
          {r.error && (
            <p className={cs.receiptNote}>
              <span>{r.error}</span> <span>{cards.receipt.applyFix(botName)}</span>
            </p>
          )}
          {r.note && <p className={cs.receiptNote}>{r.note}</p>}
        </div>
      );
    }
    case "rules-receipt":
      return <ReceiptPill tone="done" parts={[cards.receipt.rules]} />;
    case "question":
      return <Marked rowKey={`question:${card.question.question_id}`}><LiveQuestion question={card.question} botName={botName} face={face} /></Marked>;
    case "ghost-question":
      return <GhostQuestionCard botName={botName} title={card.job.title} face={face} />;
    case "job":
      return <JobCard item={orphanItem(card.key, card.job.title)} jobId={card.job.id} detail={detail} sid={sid} />;
    case "question-receipt":
      return (
        <ReceiptPill
          tone="done"
          parts={[card.how === "here" && card.answer !== undefined ? cards.receipt.answered(card.answer) : card.how === "elsewhere" ? cards.receipt.answeredElsewhere : cards.receipt.answeredPlain]}
        />
      );
  }
}

/** A card the Inbox sent you to (`?row=`): scrolled to and marked with the #10 ring. */
function Marked({ rowKey, children }: { rowKey: string; children: ReactNode }) {
  const { pulse, ref } = useRowPulse(rowKey);
  return <div ref={ref} className={pulseRing} data-row={rowKey} data-pulse={pulse}>{children}</div>;
}

function LiveApproval({ approval, botName, detail, face }: { approval: Approval; botName: string; detail: "simple" | "detailed"; face: ReactNode }) {
  const flow = useApprovalFlow(approval.approval_id);
  const actions = useApprovalActions(approval);
  const pin = usePinStatus(approval.seenAt);
  const sheet = useUrlLayer("approval");
  const settings = useUrlLayer("sheet");
  const open = (r: "sheet" | undefined) => {
    if (r === "sheet") sheet.open(approval.approval_id);
  };
  const fix = (f: RefusalFix) => {
    switch (f) {
      case "retry":
        void actions.retry().then(open);
        return;
      case "once":
        void actions.approve("once").then(open);
        return;
      case "refresh":
        void actions.refresh();
        return;
      case "pair":
        settings.open("connected");
        return;
      case "none":
        return;
    }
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
      onFix={fix}
      face={face}
    />
  );
}

function LiveQuestion({ question, botName, face }: { question: Question; botName: string; face: ReactNode }) {
  const q = useAnswerQuestion(question.question_id);
  return <QuestionCard question={question} botName={botName} busy={q.busy} failed={q.failed} onAnswer={q.answer} face={face} />;
}

/** A job card for a job whose `start_job` row isn't loaded: Core made it, so it is no ghost. */
function orphanItem(key: string, title: string): JobItem {
  return { type: "job", key, seq: -1, callId: key, title, jobId: undefined, failed: false, reason: undefined, ended: false, at: 0, coding: true };
}
