/**
 * What's happening now (BRIEF §3, S07). With one bot busy the pill reads that bot's one line
 * (the same words as its header, row and rail); with more, how many tasks run. Amber when a bot
 * needs an OK. It folds the side column on wide windows and opens the Now sheet on smaller ones.
 * Quiet when nothing happens.
 */
import { AnimatePresence, motion as m } from "motion/react";
import { shell } from "../copy/strings";
import { motion } from "../design/motion";
import { useActivityLine, useBusyBots } from "../services/bots";
import { useRunningTasks } from "./hooks";
import * as s from "./shell.css";
import { useSide } from "./side";
import { useUrlLayer } from "./urlLayer";

function Pill({ text, needsYou }: { text: string; needsYou: boolean }) {
  const side = useSide();
  const sheet = useUrlLayer("now");
  const onClick = () => {
    if (side.kind === "column") side.toggle();
    else if (side.kind === "sheet") sheet.open(true);
  };
  return (
    <m.button
      type="button"
      className={s.nowPill}
      data-needs={needsYou ? "true" : undefined}
      aria-label={shell.now(text)}
      aria-expanded={side.kind === "column" ? side.open : undefined}
      aria-haspopup={side.kind === "sheet" ? "dialog" : undefined}
      disabled={side.kind === "none"}
      onClick={onClick}
      initial={{ opacity: 0, scale: 0.9 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.9 }}
      transition={motion.land}
    >
      <span className={s.nowDot[needsYou ? "needs" : "live"]} aria-hidden="true" />
      <span className={s.pillText}>{text}</span>
    </m.button>
  );
}

function OneBot({ id, fallback, needsYou }: { id: string; fallback: string; needsYou: boolean }) {
  const { line } = useActivityLine(id);
  return <Pill text={line || fallback} needsYou={needsYou} />;
}

export function NowPill() {
  const tasks = useRunningTasks();
  const { ids, needsYou } = useBusyBots();
  // Nothing running but asks waiting: say who waits, never "0 tasks running" (S09 m14).
  const count = tasks === 0 && needsYou ? shell.waitingOnYou(ids.length) : shell.working(tasks > 0 ? tasks : ids.length);
  const show = tasks > 0 || ids.length > 0;
  const one = ids.length === 1 ? ids[0] : undefined;
  return (
    <AnimatePresence>
      {show && (one ? <OneBot key="now" id={one} fallback={count} needsYou={needsYou} /> : <Pill key="now" text={count} needsYou={needsYou} />)}
    </AnimatePresence>
  );
}
