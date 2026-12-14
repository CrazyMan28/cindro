/**
 * A bot's live card (L03, A.widgets-canvas): its title, the body drawn from the spec, and its
 * readings while someone looks. In the chat, on the Canvas and on Home it holds the chat's lease;
 * in a pop-out window, the card's own. The Canvas and Home add Pin; the desktop app adds Pop out.
 */
import { motion as m } from "motion/react";
import { useMemo } from "react";
import { cards } from "../copy/strings";
import { motion, reduced } from "../design/motion";
import { useCardPin, usePopout, useWidgetLease, useWidgetValues } from "../services/widgets";
import { useReducedMotion } from "../shell/useReducedMotion";
import { LiveBody } from "./live/LiveBody";
import * as s from "./live/live.css";
import { isLive, readSpec } from "./live/spec";

const copy = cards.live;

export type LiveCardPlace = "chat" | "canvas" | "home" | "popout";

export function LiveCard({ sessionId, cardId, title, spec, place = "chat" }: { sessionId: string; cardId: string; title: string; spec: unknown; place?: LiveCardPlace }) {
  const read = useMemo(() => readSpec(spec), [spec]);
  const live = read ? isLive(read) : false;
  const values = useWidgetValues(cardId);
  const reducedMotion = useReducedMotion();
  useWidgetLease(place === "popout" ? `widget:${cardId}` : sessionId, place === "popout" ? "popout" : "chat", live);
  const name = title || copy.untitled;
  return (
    <m.article
      className={s.frame}
      aria-label={name}
      data-card={cardId}
      initial={reducedMotion ? false : { opacity: 0, y: 6, scale: 0.99 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={reduced(motion.card, reducedMotion)}
    >
      <header className={s.head}>
        {live && <span className={s.liveDot} aria-hidden="true" />}
        <h3 className={s.headTitle}>{name}</h3>
        {place !== "popout" && <CardActions sessionId={sessionId} cardId={cardId} title={name} place={place} />}
      </header>
      <div className={s.bodyWrap}>
        {read ? <LiveBody spec={read} values={values} label={name} /> : <p className={s.notice}>{copy.cantShow}</p>}
      </div>
    </m.article>
  );
}

function CardActions({ sessionId, cardId, title, place }: { sessionId: string; cardId: string; title: string; place: LiveCardPlace }) {
  const popout = usePopout();
  const pins = useCardPin();
  const pinned = pins.pinned(sessionId, cardId);
  return (
    <>
      {popout && (
        <button type="button" className={s.iconButton} aria-label={copy.popOut(title)} title={copy.popOut(title)} onClick={() => { void popout.open({ sessionId, cardId, title }); }}>
          <span aria-hidden="true">⧉</span>
        </button>
      )}
      {(place !== "chat" || pinned) && (
        pinned
          ? <button type="button" className={s.iconButton} aria-label={copy.unpin(title)} title={copy.unpin(title)} onClick={() => { pins.unpin(sessionId, cardId); }}><span aria-hidden="true">●</span></button>
          : <button type="button" className={s.iconButton} aria-label={copy.pin(title)} title={copy.pin(title)} onClick={() => { pins.pin(sessionId, cardId); }}><span aria-hidden="true">○</span></button>
      )}
    </>
  );
}
