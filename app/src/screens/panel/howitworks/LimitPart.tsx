/**
 * Daily limit (P07): how many tokens this bot may use a day, kept in Core's capacity settings.
 * Change opens a number and Save limit; No limit clears it (Core removes a 0). Saving merges, so
 * other bots' limits stay; Core may hold the change for your OK.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { about } from "../../../copy/strings";
import { qk } from "../../../query/keys";
import { count, useDailyLimit } from "../../../services/about";
import type { BotFacts } from "../../../services/howitworks";
import { Skeleton } from "../../../ui/Skeleton";
import { Said } from "../../settings/safety/parts";
import * as p from "../panel.css";
import * as s from "./howitworks.css";
import { Part } from "./Part";

const copy = about.dailyLimit;

export function LimitPart({ bot }: { bot: BotFacts }) {
  const client = useQueryClient();
  const { budget, change } = useDailyLimit(bot.id);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const save = (tokens: number) => {
    if (change.busy) return;
    setEditing(false);
    void change.run({ agent_budgets: { [bot.id]: tokens }, merge: true });
  };
  const n = Number(draft);
  const valid = draft.trim() !== "" && Number.isInteger(n) && n > 0;
  return (
    <Part title={copy.title}>
      <Skeleton loading={budget === undefined} onRetry={() => { void client.invalidateQueries({ queryKey: qk.capacity() }); }} lines={1}>
        <p className={s.summary}>{budget ? copy.upTo(count(budget)) : copy.none}</p>
      </Skeleton>
      {editing ? (
        <div className={s.editor}>
          <label className={s.label}>
            {copy.field}
            <input type="number" min={1} step={1000} className={p.field} value={draft} onChange={(e) => { setDraft(e.target.value); }} />
          </label>
          <div className={s.buttons}>
            <button type="button" className={p.primary} aria-disabled={!valid || change.busy || undefined} onClick={() => { if (valid) save(n); }}>
              {copy.save}
            </button>
            {budget ? (
              <button type="button" className={p.small} aria-disabled={change.busy || undefined} onClick={() => { save(0); }}>
                {copy.noLimit}
              </button>
            ) : null}
            <button type="button" className={p.small} onClick={() => { setEditing(false); }}>
              {copy.cancel}
            </button>
          </div>
        </div>
      ) : (
        budget !== undefined && (
          <div className={s.buttons}>
            <button
              type="button"
              className={p.small}
              aria-expanded={false}
              onClick={() => {
                setDraft(budget ? String(budget) : "");
                setEditing(true);
              }}
            >
              {copy.change}
            </button>
          </div>
        )
      )}
      <Said outcome={change.outcome} onAgain={change.again} />
    </Part>
  );
}
