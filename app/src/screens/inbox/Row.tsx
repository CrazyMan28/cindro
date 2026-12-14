/**
 * One Inbox row (S09): the bot's face, a source line ("Forge · Approval"), the row's words and
 * actions, its time, and an amber dot when it waits on you or is new. A row the URL names
 * (`?row=`) scrolls into view and rings once (#10). Rows arrive with the stagger, leave with a
 * fade while the rest glide up (DESIGN §7.3), and a row that opens unfolds (S09 M2, M3).
 */
import { ChevronDown } from "lucide-react";
import { AnimatePresence, motion as m } from "motion/react";
import type { ReactNode } from "react";
import { inbox as t } from "../../copy/strings";
import { motion, reduced, stagger } from "../../design/motion";
import { tokens } from "../../design/tokens";
import { Face } from "../../face/Face";
import { clientFaceState } from "../../face/faceState";
import { swipeAct, useCoarsePointer, useRowPulse } from "../../services/inbox";
import { useListKeys } from "../../services/listKeys";
import { useConnection } from "../../services/services";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { pulseRing } from "../../ui/ui.css";
import type { BotRow } from "../bots/model";
import * as s from "./inbox.css";

/** A refused change shakes back (DESIGN §7.3, MOTION §3.11). */
const NUDGE = tokens.motion.nudge * 2;

export interface RowProps {
  rowKey: string;
  /** Its place in the list: rows ease in with the stagger on first show. */
  index?: number;
  bot: BotRow | undefined;
  /** Who it's from when no bot sent it (an email's sender). */
  fallbackName?: string;
  /** Worn instead of a face when no one sent it (a capture's file). */
  icon?: ReactNode;
  source: string;
  time: string;
  dot?: "waits" | "new";
  isNew?: boolean;
  /** An urgent alert: its source line is in the needs-you colour. */
  tone?: "urgent";
  /** The bot waits on you: a glow behind its face; only the newest one breathes (BRIEF §1). */
  glow?: "still" | "breathe";
  /** It just came back after Core refused: it nudges once (DESIGN §7.3). */
  rollback?: boolean;
  /** On touch, a swipe right is OK and left is Not now (BRIEF §4). */
  swipe?: { right: () => void; left: () => void };
  children: ReactNode;
  after?: ReactNode;
}

export function Row({ rowKey, index = 0, bot, fallbackName, icon, source, time, dot, isNew, tone, glow, rollback = false, swipe, children, after }: RowProps) {
  const { pulse, ref } = useRowPulse(rowKey);
  const { state } = useConnection();
  const name = bot?.name ?? fallbackName ?? "";
  const still = useReducedMotion();
  const coarse = useCoarsePointer();
  const swipes = swipe !== undefined && coarse;
  return (
    <m.li
      {...(swipes
        ? {
            drag: "x" as const,
            dragSnapToOrigin: true,
            "data-swipe": "x",
            onDragEnd: (_: unknown, info: { offset: { x: number }; velocity: { x: number } }) => {
              const way = swipeAct(info.offset.x, info.velocity.x);
              if (way) swipe[way]();
            },
          }
        : {})}
      layout="position"
      initial={{ opacity: 0, y: still ? 0 : tokens.space.s3 }}
      animate={rollback && !still ? { opacity: 1, y: 0, x: [0, NUDGE, -NUDGE, NUDGE, 0] } : { opacity: 1, y: 0, x: 0 }}
      exit={{ opacity: 0, scale: still ? 1 : tokens.motion.pressScale, transition: motion.fade }}
      transition={{ ...reduced(motion.card, still), delay: pulse === "false" ? stagger(index) : 0, x: motion.tap, layout: reduced(motion.land, still) }}
      ref={ref}
      className={`${s.row} ${pulseRing}`}
      data-row={rowKey}
      data-pulse={pulse}
      {...(tone ? { "data-tone": tone } : {})}
      {...(rollback ? { "data-rollback": "true" } : {})}
      {...(isNew !== undefined ? { "data-new": isNew ? "true" : "false" } : {})}
    >
      <span className={s.faceGlow} {...(glow ? { "data-glow": glow } : {})}>
        {icon ?? <Face name={name} body={bot?.body ?? "blob"} color={bot?.color || tokens.color.mut} state={clientFaceState(bot?.faceState ?? "idle", { offline: state !== "connected" })} size={tokens.size.faceRow} {...(bot ? { botId: bot.id } : {})} />}
      </span>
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

/**
 * A list of rows: arrow keys move through it (one Tab stop, BRIEF §4), and rows that leave fade
 * out while the rest glide into place.
 */
export function RowList({ label, children }: { label: string; children: ReactNode }) {
  const keys = useListKeys();
  return (
    <ul ref={keys} className={s.list} aria-label={label}>
      <AnimatePresence>{children}</AnimatePresence>
    </ul>
  );
}

/** Says a row opens in place; it turns when the row is open (its button's aria-expanded). */
export function Chevron() {
  return (
    <span className={s.chevron} data-chevron="" aria-hidden="true">
      <ChevronDown size={tokens.size.glyph} />
    </span>
  );
}

/** What a row shows when open: it unfolds rather than snapping in (MOTION §3, S09 M3). */
export function Unfold({ open, wide = false, children }: { open: boolean; wide?: boolean; children: ReactNode }) {
  const still = useReducedMotion();
  return (
    <AnimatePresence initial={false}>
      {open && (
        <m.div
          key="open"
          className={wide ? s.unfoldWide : s.unfold}
          initial={{ opacity: 0, y: still ? 0 : -tokens.space.s2 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, transition: motion.fade }}
          transition={reduced(motion.card, still)}
        >
          {children}
        </m.div>
      )}
    </AnimatePresence>
  );
}
