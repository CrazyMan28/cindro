/**
 * How it works (P02): the bot's setup, short. Each part shows one line and opens in place:
 * Look, Brain, On its own, Daily limit (P07), Routines, Chief of staff (Cindro only) and a folded More.
 */
import { panel as t } from "../../../copy/strings";
import { useBotFacts, useRefetchBots } from "../../../services/howitworks";
import { Skeleton } from "../../../ui/Skeleton";
import { BrainPart } from "./BrainPart";
import { ChiefPart } from "./ChiefPart";
import * as s from "./howitworks.css";
import { LimitPart } from "./LimitPart";
import { LookPart } from "./LookPart";
import { MorePart } from "./MorePart";
import { RoutinesPart } from "./RoutinesPart";
import { StagePart } from "./StagePart";

export function HowItWorksTab({ botId, name }: { botId: string; name: string }) {
  const bot = useBotFacts(botId);
  const refetch = useRefetchBots();
  if (!bot) return <Skeleton loading onRetry={refetch}>{null}</Skeleton>;
  return (
    <div className={s.parts} aria-label={t.tabs.setup} data-bot={name}>
      <LookPart bot={bot} />
      <BrainPart bot={bot} />
      <StagePart bot={bot} />
      <LimitPart bot={bot} />
      <RoutinesPart bot={bot} />
      {bot.exec && <ChiefPart />}
      <MorePart bot={bot} />
    </div>
  );
}
