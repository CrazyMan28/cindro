/**
 * A card popped out into its own window (L03, N.widget-popout): just the card, live, with a drag
 * bar and Close. It loads the card's chat (and so watches it) and holds the card's own lease.
 */
import { useParams } from "@tanstack/react-router";
import { cards, stageWords } from "../../copy/strings";
import { LiveCard } from "../../cards/LiveCard";
import { closeThisWindow } from "../../native/popout";
import { useCard } from "../../services/widgets";
import * as s from "./popout.css";

export function Popout() {
  const { sessionId = "", cardId = "" } = useParams({ strict: false });
  const { card, settled } = useCard(sessionId, cardId);
  return (
    <div className={s.page}>
      <div className={s.bar} data-tauri-drag-region="">
        <span className={s.title} data-tauri-drag-region="">{card?.title ?? ""}</span>
        <button type="button" className={s.close} onClick={() => { void closeThisWindow(); }}>{stageWords.close}</button>
      </div>
      <div className={s.body}>
        {card ? (
          <LiveCard sessionId={sessionId} cardId={cardId} title={card.title} spec={card.spec} place="popout" />
        ) : settled ? (
          <p className={s.notice}>{cards.live.gone}</p>
        ) : null}
      </div>
    </div>
  );
}
