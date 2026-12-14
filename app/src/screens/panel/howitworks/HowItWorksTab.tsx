/**
 * How it works (P02): the bot's setup, short. Each part shows one line and one opener, and its
 * editor unfolds in place: Look, Brain, On its own, Daily limit (P07), Safety (its own step, Off
 * switch and teammates: P06), Routines, Chief of staff (Cindro only), then a quiet More. While Core
 * hasn't answered, the parts' own outlines; a bot that has left the team says so and where to go.
 */
import { useEffect, useRef } from "react";
import { howItWorks as copy } from "../../../copy/strings";
import { type SetupPart, setupRow } from "../../../routes/search";
import { useBackToTeam, useBotFacts } from "../../../services/howitworks";
import * as p from "../panel.css";
import { BrainPart } from "./BrainPart";
import { ChiefPart } from "./ChiefPart";
import * as s from "./howitworks.css";
import { LimitPart } from "./LimitPart";
import { LookPart } from "./LookPart";
import { MorePart } from "./MorePart";
import { RoutinesPart } from "./RoutinesPart";
import { SafetyPart } from "./SafetyPart";
import { StagePart } from "./StagePart";

/** `focus`: the part a Settings row opened this tab on (P02), focused once the parts are drawn. */
export function HowItWorksTab({ botId, name, focus }: { botId: string; name: string; focus?: SetupPart | undefined }) {
  const { bot, gone } = useBotFacts(botId);
  const back = useBackToTeam();
  const wrap = useRef<HTMLDivElement>(null);
  const ready = bot !== undefined;
  useEffect(() => {
    if (!ready || !focus) return;
    wrap.current?.querySelector<HTMLElement>(`[data-row='${setupRow(focus)}']`)?.focus();
  }, [ready, focus]);
  if (gone) {
    return (
      <div className={s.gone}>
        <p className={s.note}>{copy.gone(name)}</p>
        <p className={s.hint}>{copy.goneHint}</p>
        <button type="button" className={p.small} onClick={back}>
          {copy.backToTeam}
        </button>
      </div>
    );
  }
  if (!bot) return <Outlines />;
  return (
    <div ref={wrap} className={s.parts}>
      <LookPart bot={bot} />
      <BrainPart bot={bot} />
      <StagePart bot={bot} />
      <LimitPart bot={bot} />
      <SafetyPart bot={bot} />
      <RoutinesPart bot={bot} />
      {bot.exec && <ChiefPart />}
      <MorePart bot={bot} />
    </div>
  );
}

/** Look, Brain, On its own and Routines as their own shapes: a title, a line, an opener. */
function Outlines() {
  return (
    <div className={s.parts} role="status" aria-label={copy.loading}>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className={s.outline} aria-hidden="true">
          <div className={s.outlineTitle} />
          <div className={s.outlineLine} />
          <div className={s.outlinePill} />
        </div>
      ))}
    </div>
  );
}
