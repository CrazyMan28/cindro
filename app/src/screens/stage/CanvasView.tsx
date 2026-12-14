/**
 * ST.Canvas (L03): the bot's live cards from its chat, newest first, each live while shown,
 * with Pin to Home and, in the desktop app, Pop out. Core lists no cards across chats (gap):
 * this is the bot's own chat.
 */
import { AnimatePresence } from "motion/react";
import { stageWords } from "../../copy/strings";
import { LiveCard } from "../../cards/LiveCard";
import { useBotCards } from "../../services/widgets";
import * as s from "./stage.css";

const t = stageWords.canvas;

export function CanvasView({ botId, name }: { botId: string; name: string }) {
  const { sid, cards, loaded } = useBotCards(botId);
  if (cards.length === 0 || !sid) {
    return (
      <div className={s.codeEmpty}>
        {loaded ? (
          <>
            <p className={s.emptyTitle}>{t.none(name)}</p>
            <p className={s.drawerLede}>{t.noneHint}</p>
          </>
        ) : (
          <p className={s.status} role="status">{t.loading}</p>
        )}
      </div>
    );
  }
  return (
    <div className={s.canvas}>
      <AnimatePresence initial={false}>
        {cards.map((c) => (
          <div key={c.cardId} className={s.canvasCell}>
            <LiveCard sessionId={sid} cardId={c.cardId} title={c.title} spec={c.spec} place="canvas" />
          </div>
        ))}
      </AnimatePresence>
    </div>
  );
}
