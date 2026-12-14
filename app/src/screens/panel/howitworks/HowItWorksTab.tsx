/**
 * How it works (P02): the bot's setup, short. Each part shows one line and one opener, and its
 * editor unfolds in place: Look, Brain, On its own, Routines, Chief of staff (Cindro only), then
 * a quiet More. While Core hasn't answered, the parts' own outlines; a bot that has left the team
 * says so and where to go.
 */
import { howItWorks as copy } from "../../../copy/strings";
import { useBackToTeam, useBotFacts } from "../../../services/howitworks";
import * as p from "../panel.css";
import { BrainPart } from "./BrainPart";
import { ChiefPart } from "./ChiefPart";
import * as s from "./howitworks.css";
import { LookPart } from "./LookPart";
import { MorePart } from "./MorePart";
import { RoutinesPart } from "./RoutinesPart";
import { StagePart } from "./StagePart";

export function HowItWorksTab({ botId, name }: { botId: string; name: string }) {
  const { bot, gone } = useBotFacts(botId);
  const back = useBackToTeam();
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
    <div className={s.parts}>
      <LookPart bot={bot} />
      <BrainPart bot={bot} />
      <StagePart bot={bot} />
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
