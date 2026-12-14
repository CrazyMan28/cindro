/**
 * On its own (P02): what the bot may do alone, in one line until you change it. Arrow keys only
 * move between the choices; Enter, Space or a click sends one. Lowering applies at once with
 * Undo; raising may wait for your OK (Core's team ask or its host-security hold): the choice it
 * waits for is marked, never checked, with Open and Cancel the ask.
 */
import { useEffect, useRef } from "react";
import { howItWorks as copy } from "../../../copy/strings";
import { STAGES, type Stage } from "../../../protocol/contractA/methods/howitworks";
import { type BotFacts, useSetStage } from "../../../services/howitworks";
import { Segmented } from "../../../ui/Segmented";
import * as p from "../panel.css";
import * as s from "./howitworks.css";
import { escCloses, useFold } from "./fold";
import { HeldNote, Part, Refusal, Unfold } from "./Part";

export function StagePart({ bot }: { bot: BotFacts }) {
  const fold = useFold();
  const stage = useSetStage(bot);
  // Core applied what it waited for: nothing waits any more.
  const held = stage.held && stage.held.value !== bot.stage ? stage.held : undefined;
  return (
    <Part title={copy.parts.stage}>
      <p className={s.summary}>{copy.stage.line(copy.stage.options[bot.stage], copy.stage.hints[bot.stage])}</p>
      <div className={s.buttons}>
        <button id={fold.id} type="button" className={p.small} aria-expanded={fold.open} onClick={fold.toggle}>
          {copy.stage.change(bot.name)}
        </button>
      </div>
      {fold.open && <Editor bot={bot} pending={held?.value as Stage | undefined} busy={stage.busy} choose={(st) => { void stage.choose(st); }} onDone={fold.close} />}
      <Refusal error={stage.error} />
      <HeldNote held={held} onCancel={stage.cancelAsk} />
    </Part>
  );
}

function Editor({ bot, pending, busy, choose, onDone }: { bot: BotFacts; pending: Stage | undefined; busy: boolean; choose: (st: Stage) => void; onDone: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.querySelector<HTMLElement>("[role='radio'][tabindex='0']")?.focus(); }, []);
  return (
    <Unfold>
      <div ref={box} className={s.editor} onKeyDown={escCloses(onDone)}>
        <Segmented commit="explicit" label={copy.stage.label(bot.name)} options={STAGES.map((id) => ({ id, label: copy.stage.options[id] }))} value={bot.stage} pending={pending} disabled={busy} onChange={choose} />
      </div>
    </Unfold>
  );
}
