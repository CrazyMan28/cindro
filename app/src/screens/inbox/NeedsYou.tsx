/**
 * Needs you (S09, DESIGN §6.8): live approvals and questions, newest first, filtered by bot. An
 * approval opens in place as its card (Approve, Deny, and the sheet when Approve needs more); a
 * question goes to its chat, its card marked there (#10). Waiting bots wear the glow (BRIEF §1).
 */
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { inbox as t, pages } from "../../copy/strings";
import { useApproval } from "../../services/approvals";
import { agoWords, useBotName, useBotsById, useHandled, useOpenAsk, useWaiting, type WaitRow } from "../../services/inbox";
import { useMinuteNow } from "../../services/home";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { EmptyState } from "../../ui/EmptyState";
import { CardSlot } from "../chat/CardSlot";
import { Filters } from "./Filters";
import { Chevron, Row, RowList, Unfold } from "./Row";
import * as s from "./inbox.css";

function ApprovalInPlace({ id, botName }: { id: string; botName: string }) {
  const approval = useApproval(id);
  if (!approval) return null;
  return (
    <div className={s.inPlace}>
      <CardSlot card={{ kind: "approval", key: `approval:${id}`, at: approval.seenAt, approval }} botName={botName} detail="simple" />
    </div>
  );
}

function WaitItem({ r, index, now, newest }: { r: WaitRow; index: number; now: number; newest: boolean }) {
  const bots = useBotsById();
  const nameOf = useBotName();
  const openAsk = useOpenAsk();
  const still = useReducedMotion();
  const [open, setOpen] = useState(false);
  const name = nameOf(r.botId);
  const approval = r.kind === "approval";
  return (
    <Row
      rowKey={r.key}
      index={index}
      bot={bots.get(r.botId)}
      fallbackName={name}
      source={t.source(name, approval ? t.approval : t.question)}
      time={agoWords(r.at, now)}
      glow={newest && !still ? "breathe" : "still"}
      after={approval ? <Unfold open={open} wide><ApprovalInPlace id={r.id} botName={name} /></Unfold> : undefined}
    >
      <button
        type="button"
        className={s.title}
        {...(approval ? { "aria-expanded": open } : {})}
        onClick={() => { if (approval) setOpen((o) => !o); else openAsk(r); }}
      >
        <span className={s.titleText}>{r.text}</span>
        {approval && <Chevron />}
      </button>
    </Row>
  );
}

export function NeedsYou() {
  const rows = useWaiting();
  const handled = useHandled();
  const nameOf = useBotName();
  const now = useMinuteNow();
  const [pick, setPick] = useState("all");
  const navigate = useNavigate();
  if (rows.length === 0) {
    return (
      <EmptyState
        title={pages.inbox.empty["needs-you"]}
        {...(handled.length > 0 ? { body: t.handledToday(handled.length) } : {})}
        action={{ label: t.handled, onClick: () => { void navigate({ to: "/inbox/$segment", params: { segment: "updates" } }); } }}
      />
    );
  }
  const ids = [...new Set(rows.map((r) => r.botId))];
  const shown = pick === "all" || !ids.includes(pick) ? rows : rows.filter((r) => r.botId === pick);
  const options = [{ id: "all", label: t.all }, ...ids.map((id) => ({ id, label: nameOf(id) }))];
  return (
    <>
      {ids.length > 1 && <Filters options={options} value={ids.includes(pick) ? pick : "all"} onChange={setPick} />}
      <RowList label={t.segment["needs-you"]}>
        {shown.map((r, i) => <WaitItem key={r.key} r={r} index={i} now={now} newest={i === 0} />)}
      </RowList>
    </>
  );
}
