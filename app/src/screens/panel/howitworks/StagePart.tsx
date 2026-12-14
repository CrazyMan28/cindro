/**
 * On its own (P02): what the bot may do alone. Lowering applies at once; raising waits for your
 * OK (Core's team ask or its host-security hold) and is never shown as done before Core says so.
 */
import { useState } from "react";
import { howItWorks as copy } from "../../../copy/strings";
import { STAGES, type Stage } from "../../../protocol/contractA/methods/howitworks";
import { type BotFacts, isHeld, useCaller, useRefetchBots } from "../../../services/howitworks";
import { Segmented } from "../../../ui/Segmented";
import * as s from "./howitworks.css";
import { Part } from "./Part";

export function StagePart({ bot }: { bot: BotFacts }) {
  const call = useCaller();
  const refetch = useRefetchBots();
  const [asked, setAsked] = useState<Stage | undefined>(undefined);
  const waiting = asked !== undefined && asked !== bot.stage;
  const choose = async (stage: Stage) => {
    setAsked(undefined);
    const r = await call.run("bots.stage.set", { id: bot.id, stage }, { reason: copy.stage.reason(bot.name) });
    if (!r) return;
    if (isHeld(r)) setAsked(stage);
    refetch();
  };
  return (
    <Part title={copy.parts.stage}>
      <Segmented label={copy.stage.label(bot.name)} options={STAGES.map((id) => ({ id, label: copy.stage.options[id] }))} value={bot.stage} onChange={(st) => { void choose(st); }} />
      <p className={s.hint}>{copy.stage.hints[bot.stage]}</p>
      {waiting && <p className={s.note} role="status">{copy.waiting}</p>}
      {call.error && <p className={s.error} role="alert">{call.error}</p>}
    </Part>
  );
}
