/**
 * The status line above the composer (S07, DESIGN 6.5 "Status line + composer"): the bot's one
 * activity line, the same words as its header, its Team row, the rail and the Now pill. The
 * turn's Stop is the composer's, beside Send; a job's Stop is on its card.
 */
import { activity as copy } from "../../copy/strings";
import { useActivityLine } from "../../services/bots";
import { ActivityLine } from "../../ui/ActivityLine";
import * as s from "./chat.css";

export function StatusLine({ botId, name }: { botId: string; name: string }) {
  const { activity, line } = useActivityLine(botId);
  const spoken = activity.kind === "still_working" ? copy.stillWorkingSpoken : activity.text;
  return (
    <div role="status" aria-label={copy.statusLine(name)} className={s.statusLine}>
      <ActivityLine text={line} needsYou={activity.kind === "needs_ok"} spoken={spoken} />
    </div>
  );
}
