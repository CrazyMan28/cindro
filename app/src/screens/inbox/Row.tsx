/**
 * One Inbox row (S09): the bot's face, a source line ("Forge · Approval"), the row's words and
 * actions, its time, and an amber dot when it waits on you or is new. A row the URL names
 * (`?row=`) scrolls into view and pulses (#10).
 */
import { motion as m } from "motion/react";
import type { ReactNode } from "react";
import { inbox as t } from "../../copy/strings";
import { motion, reduced, stagger } from "../../design/motion";
import { tokens } from "../../design/tokens";
import { Face } from "../../face/Face";
import { clientFaceState } from "../../face/faceState";
import { useRowPulse } from "../../services/inbox";
import { useConnection } from "../../services/services";
import { useReducedMotion } from "../../shell/useReducedMotion";
import type { BotRow } from "../bots/model";
import * as s from "./inbox.css";

export interface RowProps {
  rowKey: string;
  /** Its place in the list: rows ease in with the stagger on first show. */
  index?: number;
  bot: BotRow | undefined;
  /** Who it's from when no bot sent it (an email's sender). */
  fallbackName?: string;
  source: string;
  time: string;
  dot?: "waits" | "new";
  isNew?: boolean;
  children: ReactNode;
  after?: ReactNode;
}

export function Row({ rowKey, index = 0, bot, fallbackName, source, time, dot, isNew, children, after }: RowProps) {
  const { pulse, ref } = useRowPulse(rowKey);
  const { state } = useConnection();
  const name = bot?.name ?? fallbackName ?? "";
  const still = useReducedMotion();
  return (
    <m.li
      initial={{ opacity: 0, y: still ? 0 : tokens.space.s3 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...reduced(motion.card, still), delay: stagger(index) }}
      ref={ref} className={s.row} data-row={rowKey} data-pulse={pulse ? "true" : "false"} {...(isNew !== undefined ? { "data-new": isNew ? "true" : "false" } : {})}>
      <Face name={name} body={bot?.body ?? "blob"} color={bot?.color || tokens.color.mut} state={clientFaceState(bot?.faceState ?? "idle", { offline: state !== "connected" })} size={tokens.size.faceRow} {...(bot ? { botId: bot.id } : {})} />
      <div className={s.main}>
        <span className={s.source}>{source}</span>
        {children}
      </div>
      <span className={s.meta}>
        <span>{time}</span>
        {dot && <span className={s.dot} role="img" aria-label={dot === "waits" ? t.waitsOnYou : t.isNew} />}
      </span>
      {after}
    </m.li>
  );
}
