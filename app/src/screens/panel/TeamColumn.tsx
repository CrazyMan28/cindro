/**
 * The chat-list column on large windows (S08, DESIGN §6.6): the team, to switch bots without
 * leaving the chat. The bot shown is marked as the current page.
 */
import { Link } from "@tanstack/react-router";
import { panel as t } from "../../copy/strings";
import { tokens } from "../../design/tokens";
import { Face } from "../../face/Face";
import { clientFaceState } from "../../face/faceState";
import { useActivityLine, useBotRows } from "../../services/bots";
import { useConnection } from "../../services/services";
import type { BotRow } from "../bots/model";
import * as s from "./panel.css";

function Member({ row }: { row: BotRow }) {
  const { line } = useActivityLine(row.id);
  const { state } = useConnection();
  return (
    <Link to="/team/$botId" params={{ botId: row.id }} className={s.teamLink} activeOptions={{ exact: false }}>
      <Face name={row.name} body={row.body} color={row.color || tokens.color.mut} state={clientFaceState(row.faceState, { offline: state !== "connected" })} activity={line} size={tokens.size.faceSub} botId={row.id} />
      <span className={s.teamText}>
        <span className={s.teamName}>{row.name}</span>
        {line && <span className={s.teamLine}>{line}</span>}
      </span>
    </Link>
  );
}

export function TeamColumn() {
  const rows = useBotRows();
  if (!rows) return null;
  return (
    <nav className={s.team} aria-label={t.team}>
      {rows.map((r) => <Member key={r.id} row={r} />)}
    </nav>
  );
}
