/**
 * More (P02): a quiet fold at the end of the tab, not a card. How the bot answers (quick replies
 * that hand longer work to tasks, or all in one go), changed only on Enter or a click, with Undo;
 * and Archive, which takes you back to the team, where Undo brings the bot back. Cindro can't be
 * archived.
 */
import { useId } from "react";
import { howItWorks as copy } from "../../../copy/strings";
import { ARCHITECTURES } from "../../../protocol/contractA/methods/howitworks";
import { type BotFacts, useArchitecture, useMoreActions } from "../../../services/howitworks";
import { Segmented } from "../../../ui/Segmented";
import * as p from "../panel.css";
import * as s from "./howitworks.css";
import { escCloses, useFold } from "./fold";
import { Refusal, Unfold } from "./Part";

export function MorePart({ bot }: { bot: BotFacts }) {
  const fold = useFold();
  const id = useId();
  return (
    <div className={s.fold}>
      <button id={fold.id} type="button" className={s.foldButton} aria-label={copy.more.toggle(bot.name)} aria-expanded={fold.open} aria-controls={fold.open ? id : undefined} onClick={fold.toggle}>
        {copy.more.label}
        <svg className={s.chevron} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {fold.open && (
        <Unfold>
          <div id={id} className={s.editor} onKeyDown={escCloses(fold.close)}>
            <MoreBody bot={bot} />
          </div>
        </Unfold>
      )}
    </div>
  );
}

function MoreBody({ bot }: { bot: BotFacts }) {
  const architecture = useArchitecture(bot.id, true);
  const more = useMoreActions(bot);
  const now = ARCHITECTURES.find((a) => a === architecture);
  return (
    <>
      <Segmented
        commit="explicit"
        label={copy.more.answers(bot.name)}
        options={ARCHITECTURES.map((a) => ({ id: a, label: copy.more[a] }))}
        value={now}
        disabled={more.busy}
        onChange={(a) => { void more.answer(a, now); }}
      />
      {!bot.exec && (
        <div className={s.buttons}>
          <button type="button" className={p.small} disabled={more.busy} onClick={() => { void more.archive(); }}>
            {copy.more.archive(bot.name)}
          </button>
        </div>
      )}
      <Refusal error={more.error} />
    </>
  );
}
