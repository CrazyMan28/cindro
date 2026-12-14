/**
 * L01 the peek on the bot's panel: a thumbnail of the bot's computer (a 320 px watch) on the
 * glass, its state in words, and Open, which grows the same canvas into the Stage (shared
 * element #5). While shown it holds the viewing lease. An asleep computer shows the empty glass
 * and is not watched (the peek never wakes it).
 */
import { useNavigate } from "@tanstack/react-router";
import { motion as m } from "motion/react";
import { panel as words, stageWords as t } from "../../copy/strings";
import { motion, reduced } from "../../design/motion";
import { tokens } from "../../design/tokens";
import { useDesktopFrames } from "../../services/desktopFrames";
import { portalKeyFor, useViewingLease } from "../../services/stage";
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
  return (
    <m.figure layoutId={`desk:${botId}`} className={s.peek} aria-label={t.title(name)} data-state={state} transition={reduced(motion.card, reducedMotion)}>
      {state !== "asleep" && <Watch botId={botId} />}
      <CanvasSlot portalKey={portalKeyFor(botId)} label={t.screen(name)} className={s.peekSlot} />
      <button
        type="button"
        className={s.peekOpen}
        aria-label={t.open(name)}
        onClick={() => { void navigate({ to: "/team/$botId/task/$kind", params: { botId, kind: "computer" } }); }}
      >
        <span className={s.peekState}>{words.activity.computerState[state]}</span>
        <span className={s.peekHint}>{words.activity.computerHint[state]}</span>
      </button>
    </m.figure>
  );
}
