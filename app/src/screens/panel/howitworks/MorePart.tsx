/**
 * More (P02): the rarely-changed things, folded. How the bot answers (talker hands longer work
 * to tasks; classic does it all in one turn) and Archive, with Undo. Cindro can't be archived.
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { howItWorks as copy } from "../../../copy/strings";
import { ARCHITECTURES, type Architecture } from "../../../protocol/contractA/methods/howitworks";
import { qk } from "../../../query/keys";
import { type BotFacts, useArchitecture, useCaller, useRefetchBots, useUndoToast } from "../../../services/howitworks";
import { Segmented } from "../../../ui/Segmented";
import * as p from "../panel.css";
import * as s from "./howitworks.css";
import { Part } from "./Part";

export function MorePart({ bot }: { bot: BotFacts }) {
  const [open, setOpen] = useState(false);
  return (
    <Part
      title={copy.parts.more}
      action={
        <button type="button" className={p.small} aria-expanded={open} aria-label={copy.moreFor(bot.name)} onClick={() => { setOpen((o) => !o); }}>
          {open ? copy.brain.close : copy.parts.more}
        </button>
      }
    >
      {open && <MoreBody bot={bot} />}
    </Part>
  );
}

function MoreBody({ bot }: { bot: BotFacts }) {
  const architecture = useArchitecture(bot.id, true);
  const client = useQueryClient();
  const call = useCaller();
  const refetch = useRefetchBots();
  const undoToast = useUndoToast();
  const choose = async (a: Architecture) => {
    if (await call.run("bots.architecture.set", { id: bot.id, architecture: a })) void client.invalidateQueries({ queryKey: qk.architecture(bot.id) });
  };
  const archive = async () => {
    if (!(await call.run("bots.archive", { id: bot.id }))) return;
    refetch();
    undoToast(copy.more.archived(bot.name), { method: "bots.restore", params: { id: bot.id } }, refetch);
  };
  return (
    <>
      <Segmented
        label={copy.more.answers(bot.name)}
        options={ARCHITECTURES.map((id) => ({ id, label: copy.more[id] }))}
        value={ARCHITECTURES.find((a) => a === architecture)}
        onChange={(a) => { void choose(a); }}
      />
      <p className={s.hint}>{copy.more.hint}</p>
      {!bot.exec && (
        <div className={s.buttons}>
          <button type="button" className={p.small} disabled={call.busy} onClick={() => { void archive(); }}>
            {copy.more.archive(bot.name)}
          </button>
        </div>
      )}
      {call.error && <p className={s.error} role="alert">{call.error}</p>}
    </>
  );
}
