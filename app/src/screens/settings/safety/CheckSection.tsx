/**
 * Safety check (P06): Core's own look at your setup (`security.overview`). Each problem comes
 * with one fix: the section that fixes it opens, or Ask Cindro. With no Safety reviewer, Ask first
 * instead is offered too.
 */
import { useQueryClient } from "@tanstack/react-query";
import { safety as copy } from "../../../copy/strings";
import { qk } from "../../../query/keys";
import { useChange, useSafetyCheck } from "../../../services/safety";
import { useAskCindro } from "../../../services/settings";
import * as c from "../connected/connected.css";
import { Fold, Said } from "./parts";
import * as s from "./safety.css";

/** Which section fixes each kind of problem. */
const FIXES: Readonly<Record<string, string>> = { reviewer: "reviewer", rules: "houseRules", access: "botPermissions" };

export function CheckSection({ open, onToggle, goTo }: { open: boolean; onToggle: () => void; goTo: (row: string) => void }) {
  const data = useSafetyCheck();
  const client = useQueryClient();
  const ask = useAskCindro();
  const askFirst = useChange("policy.mode.set", [qk.policyMode(), qk.safety()]);
  let line: string | undefined;
  if (data) line = data.issues.length === 0 ? copy.check.allGood : copy.check.count(data.issues.length);
  return (
    <Fold
      row="safetyCheck"
      title={copy.titles.check}
      line={line}
      open={open}
      onToggle={onToggle}
      onRetry={() => { void client.invalidateQueries({ queryKey: qk.safetyCheck() }); }}
    >
      {data && data.issues.length > 0 && (
        <ul className={c.list} aria-label={copy.titles.check}>
          {data.issues.map((issue) => {
            const to = FIXES[issue.recovery];
            return (
              <li key={`${issue.code}:${issue.bot_id ?? ""}`} className={c.item}>
                <div className={c.itemText}>
                  <span className={c.itemName}>
                    <span className={s.severity} data-severity={issue.severity} aria-hidden="true" />
                    {issue.title}
                  </span>
                  <span className={c.itemSub}>{issue.detail}</span>
                </div>
                <div className={c.buttons}>
                  <button type="button" className={c.primary} onClick={() => { if (to) goTo(to); else ask(issue.title); }}>
                    {copy.check.fix[issue.recovery] ?? copy.check.fix.advanced}
                  </button>
                  {issue.code === "reviewer_inactive" && (
                    <button
                      type="button"
                      className={c.small}
                      aria-disabled={askFirst.busy || undefined}
                      onClick={() => { if (!askFirst.busy) void askFirst.run({ mode: "Ask" }); }}
                    >
                      {copy.check.askFirst}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <Said outcome={askFirst.outcome} onAgain={askFirst.again} />
    </Fold>
  );
}
