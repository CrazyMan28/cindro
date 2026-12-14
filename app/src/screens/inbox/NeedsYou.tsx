/**
 * Needs you (S09, DESIGN §6.8): live approvals and questions, newest first, filtered by bot. An
 * approval opens its sheet; a question goes to its bot's chat, where its card is answered.
 */
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { inbox as t, pages } from "../../copy/strings";
import { agoWords, useBotName, useBotsById, useWaiting, type WaitRow } from "../../services/inbox";
import { useShownAt } from "../../services/panel";
import { useUrlLayer } from "../../shell/urlLayer";
import { EmptyState } from "../../ui/EmptyState";
import { Filters } from "./Filters";
import { Row } from "./Row";
import * as s from "./inbox.css";

export function NeedsYou() {
  const rows = useWaiting();
  const bots = useBotsById();
  const nameOf = useBotName();
  const now = useShownAt();
  const [pick, setPick] = useState("all");
  const approval = useUrlLayer("approval");
  const navigate = useNavigate();
  if (rows.length === 0) {
    return <EmptyState title={pages.inbox.empty["needs-you"]} action={{ label: t.handled, onClick: () => { void navigate({ to: "/inbox/$segment", params: { segment: "updates" } }); } }} />;
  }
  const ids = [...new Set(rows.map((r) => r.botId))];
  const shown = pick === "all" || !ids.includes(pick) ? rows : rows.filter((r) => r.botId === pick);
  const options = [{ id: "all", label: t.all }, ...ids.map((id) => ({ id, label: nameOf(id) }))];
  const openRow = (r: WaitRow) => {
    if (r.kind === "approval") approval.open(r.id);
    else void navigate({ to: "/team/$botId", params: { botId: r.botId } });
  };
  return (
    <>
      {ids.length > 1 && <Filters options={options} value={ids.includes(pick) ? pick : "all"} onChange={setPick} />}
      <ul className={s.list} aria-label={t.segment["needs-you"]}>
        {shown.map((r, i) => {
          return (
            <Row key={r.key} rowKey={r.key} index={i} bot={bots.get(r.botId)} fallbackName={nameOf(r.botId)} source={t.source(nameOf(r.botId), r.kind === "approval" ? t.approval : t.question)} time={agoWords(r.at, now)} dot="waits">
              <button type="button" className={s.title} onClick={() => { openRow(r); }}>{r.text}</button>
            </Row>
          );
        })}
      </ul>
    </>
  );
}
