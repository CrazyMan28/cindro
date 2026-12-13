/** What's happening now (BRIEF §3): how many tasks are running. Quiet when nothing runs. */
import { AnimatePresence, motion as m } from "motion/react";
import { shell } from "../copy/strings";
import { motion } from "../design/motion";
import { useAppData } from "../services/services";
import * as s from "./shell.css";

export function NowPill() {
  const working = useAppData((d) => Object.values(d.jobs).filter((j) => j.state === "running" || j.state === "queued").length);
  return (
    <AnimatePresence>
      {working > 0 && (
        <m.span className={s.nowPill} initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }} transition={motion.land}>
          <span className={s.dot.busy} aria-hidden="true" />
          {shell.working(working)}
        </m.span>
      )}
    </AnimatePresence>
  );
}
