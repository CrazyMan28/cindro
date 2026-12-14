/**
 * The chat-list column on large windows (S08, DESIGN §6.6): the team, to switch bots without
 * leaving the chat. The bot shown is marked as the current page; a hover or press warms the next
 * bot's panel and chat (DESIGN §8.1).
 */
import { Link } from "@tanstack/react-router";
import { panel as t } from "../../copy/strings";
import { tokens } from "../../design/tokens";
import { Face } from "../../face/Face";
import { clientFaceState } from "../../face/faceState";
import { useActivityLine, useBotRows, usePrefetchBot } from "../../services/bots";
import { useConnection } from "../../services/services";
import type { BotRow } from "../bots/model";
import * as s from "./panel.css";

function Member({ row }: { row: BotRow }) {
  const { line } = useActivityLine(row.id);
  const { state } = useConnection();
  const prefetch = usePrefetchBot(row);
  return (
    <Link to="/team/$botId" params={{ botId: row.id }} className={s.teamLink} activeOptions={{ exact: false }} {...prefetch}>
      <Face name={row.name} body={row.body} color={row.color || tokens.color.mut} state={clientFaceState(row.faceState, { offline: state !== "connected" })} activity={line} size={tokens.size.faceRow} botId={row.id} />
      <span className={s.teamText}>
        <span className={s.teamName}>{row.name}</span>
        {line && <span className={s.teamLine}>{line}</span>}
      </span>
    </Link>
  );
}

export function TeamColumn() {
  const rows = useBotRows().rows;
  if (!rows) return null;
  return (
    <nav className={s.team} aria-labelledby="team-column-title">
      <h2 id="team-column-title" className={s.groupTitle}>{t.team}</h2>
      {rows.map((r) => <Member key={r.id} row={r} />)}
    </nav>
  );
}
