/**
 * L01 the peek on the bot's panel: a thumbnail of the bot's computer (a 320 px watch) on the
 * glass, its state in words, and Open, which grows the same canvas into the Stage (shared
 * element #5; the peek has the desktop's shape, as the Stage's well does, so the move is
 * uniform). While shown it holds the viewing lease. An asleep computer shows the empty glass
 * (a screen's outline) and is not watched (the peek never wakes it).
 */
import { useNavigate } from "@tanstack/react-router";
import { motion as m } from "motion/react";
import { panel as words, stageWords as t } from "../../copy/strings";
import { motion, reduced } from "../../design/motion";
import { tokens } from "../../design/tokens";
import { useDesktopFrames } from "../../services/desktopFrames";
import { deskRatio, portalKeyFor, useDeskInfo, useViewingLease } from "../../services/stage";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { CanvasSlot } from "../../ui/CanvasPortal";
import * as s from "./stage.css";

type PeekState = "asleep" | "awake" | "working";

/** The thumbnail watch and the viewing lease, only while the computer is awake. */
function Watch({ botId }: { botId: string }) {
  useDesktopFrames(portalKeyFor(botId), { botId }, { width: tokens.size.computerThumb, mode: "thumb" });
  useViewingLease(botId);
  return null;
}

export function ComputerPeek({ botId, name, state }: { botId: string; name: string; state: PeekState }) {
  const navigate = useNavigate();
  const reducedMotion = useReducedMotion();
  // The desktop's shape, only once it is awake (asleep, the peek asks Core nothing; 16:9).
  const info = useDeskInfo(botId, undefined, state !== "asleep").data;
  return (
    <m.figure
      layoutId={`desk:${botId}`}
      className={s.peek}
      style={{ [s.ratio.slice(4, -1)]: String(deskRatio(info)) }}
      aria-label={t.title(name)}
      data-state={state}
      transition={reduced(motion.big, reducedMotion)}
    >
      {state !== "asleep" && <Watch botId={botId} />}
      <div className={s.peekEmpty} aria-hidden="true">
        <span className={s.peekEmptyWindow} />
        <span className={s.peekEmptyBar} />
      </div>
      <CanvasSlot portalKey={portalKeyFor(botId)} label={t.screen(name)} className={s.peekSlot} />
      <button
        type="button"
        className={s.peekOpen}
        onClick={() => { void navigate({ to: "/team/$botId/task/$kind", params: { botId, kind: "computer" } }); }}
      >
        <span className={s.srOnly}>{t.open(name)}</span>
        <svg className={s.peekGlyph} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" />
        </svg>
        <span className={s.peekWords}>
          <span className={s.peekState}>{words.activity.computerState[state]}</span>
          <span className={s.peekHint}>{words.activity.computerHint[state]}</span>
        </span>
      </button>
    </m.figure>
  );
}
