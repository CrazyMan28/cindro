/**
 * The status line above the composer (S07, DESIGN §5 and 6.5): the bot's face, its one activity
 * line (the same words as its header, its Team row, the rail and the Now pill) and, once the turn
 * has ended with tasks still going, Stop for the whole chat (`session.cancel`). While a turn runs
 * the composer's Stop beside Send does that, so there is one Stop at a time (DESIGN §12). A tap on
 * the line goes to the newest running task's card; while a permission waits on a card here, the
 * line points at it.
 */
import { activity as copy, cards } from "../../copy/strings";
import { tokens } from "../../design/tokens";
import { Face } from "../../face/Face";
import type { StateName } from "../../face/spec";
import { useActivityLine } from "../../services/bots";
import { useChatStop } from "../../services/jobs";
import { ActivityLine } from "../../ui/ActivityLine";
import * as s from "./chat.css";

interface Props {
  botId: string;
  name: string;
  sid: string | undefined;
  face: { body?: string; color: string; state: StateName };
  /** A turn runs: the composer has the Stop. */
  working: boolean;
  /** The newest running task's card, if any: a tap on the line goes there. */
  onJump: (() => void) | undefined;
  /** A permission waits on a card in this chat. */
  waitingOnCard: boolean;
}

export function StatusLine({ botId, name, sid, face, working, onJump, waitingOnCard }: Props) {
  const { activity, line } = useActivityLine(botId);
  const { stop, stopping, active } = useChatStop(sid);
  const pointAtCard = waitingOnCard && activity.kind === "needs_ok";
  const text = pointAtCard ? cards.job.waitingOnCard : line;
  const spoken = pointAtCard ? text : activity.kind === "still_working" ? copy.stillWorkingSpoken : activity.text;
  const words = <ActivityLine text={text} needsYou={activity.kind === "needs_ok"} spoken={spoken} />;
  return (
    <div className={s.statusBar} data-testid="status-line">
      {text && <Face name={name} {...(face.body ? { body: face.body } : {})} color={face.color} state={face.state} size={tokens.size.faceSub} botId={botId} />}
      <div role="status" aria-label={copy.statusLine(name)} className={s.statusLine}>
        {onJump && text ? (
          <button type="button" className={s.statusJump} aria-label={copy.showTask} onClick={onJump}>
            {words}
          </button>
        ) : (
          words
        )}
      </div>
      {!working && active > 0 && (
        <button type="button" className={s.statusStop} aria-label={copy.stopTasks(name)} disabled={stopping} onClick={stop}>
          {stopping ? copy.stopping : copy.stop}
        </button>
      )}
    </div>
  );
}
