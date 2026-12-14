/**
 * Standing OKs (P06): what a bot may do without asking each time, because you chose Always on an
 * ask. Each can be revoked at once (`grants.revoke`); a new one only comes from an ask.
 */
import { useQueryClient } from "@tanstack/react-query";
import { safety as copy } from "../../../copy/strings";
import { qk } from "../../../query/keys";
import { useBotNames } from "../../../services/folders";
import { useChange, useStandingOks, when } from "../../../services/safety";
import * as c from "../connected/connected.css";
import { Fold, Said } from "./parts";

export function OksSection({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const bots = useBotNames();
  const client = useQueryClient();
  const nameOf = (id: string) => bots.find((b) => b.id === id)?.name ?? id;
  const oks = useStandingOks(nameOf, when);
  const revoke = useChange("grants.revoke", [qk.standingOks(), qk.policyMode()]);
  let line: string | undefined;
  if (oks) line = oks.length > 0 ? copy.oks.count(oks.length) : copy.oks.none;
  return (
    <Fold
      row="standingOks"
      title={copy.titles.oks}
      line={line}
      open={open}
      onToggle={onToggle}
      onRetry={() => { void client.invalidateQueries({ queryKey: qk.standingOks() }); }}
    >
      {oks && oks.length > 0 && (
        <ul className={c.list} aria-label={copy.titles.oks}>
          {oks.map((ok) => (
            <li key={ok.key} className={c.item}>
              <div className={c.itemHead}>
                <span className={c.line}>{ok.line}</span>
                <button
                  type="button"
                  className={c.small}
                  aria-disabled={revoke.busy || undefined}
                  onClick={() => { if (!revoke.busy) void revoke.run(ok.revoke); }}
                >
                  {copy.oks.revoke}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <p className={c.hint}>{copy.oks.hint}</p>
      <Said outcome={revoke.outcome} onAgain={revoke.again} />
    </Fold>
  );
}
