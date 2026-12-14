/**
 * What's happening now (BRIEF §3, S07). A bot that needs you: who and what, in amber. More than
 * one task: how many. One busy bot: its line (the same words as its header, row and rail), named
 * away from its own page. Several bots: how many. Green while a bot holds Done. It is one control
 * throughout (focus stays on it as the words change), and quiet when nothing happens. It folds the
 * side column on wide windows, and opens the Now sheet anywhere else (a sheet grows from it).
 */
import { useParams } from "@tanstack/react-router";
import { AnimatePresence, motion as m } from "motion/react";
import { shell } from "../copy/strings";
import { motion } from "../design/motion";
import { useNowPill } from "../services/bots";
import * as s from "./shell.css";
import { useSide } from "./side";
import { useUrlLayer } from "./urlLayer";

export function NowPill() {
  const here = useParams({ strict: false }).botId;
  const { show, words, time, tone } = useNowPill(here);
  const { kind, open, toggle, pill } = useSide();
  const sheet = useUrlLayer("now");
  const column = kind === "column";
  const onClick = () => {
    if (column) toggle();
    else sheet.open(true);
  };
  const text = time === undefined ? words : `${words} ${time}`;
  return (
    <AnimatePresence>
      {show && (
        <m.button
          key="now"
          ref={pill}
          type="button"
          className={s.nowPill}
          data-needs={tone === "needs" ? "true" : undefined}
          data-tone={tone}
          aria-label={shell.now(text)}
          aria-expanded={column ? open : undefined}
          aria-haspopup={column ? undefined : "dialog"}
          onClick={onClick}
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.9 }}
          transition={motion.land}
        >
          <span className={s.nowDot[tone]} aria-hidden="true" />
          <span className={s.pillText}>{words}</span>
          {time !== undefined && " "}
          {time !== undefined && <span className={s.nowTime} data-part="time">{time}</span>}
        </m.button>
      )}
    </AnimatePresence>
  );
}
