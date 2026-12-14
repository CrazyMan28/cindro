/**
 * Safety check (P06): Core's own look at your setup (`security.overview`). Each problem comes
 * with one fix: the section that fixes it opens, or Ask Cindro. With no Safety reviewer, Ask first
 * instead is offered too. Problems show in the app's words by their code, never Core's texts
 * (review fix: those use internal words); only the first, most serious, fix leads.
 */
import { useQueryClient } from "@tanstack/react-query";
import { safety as copy } from "../../../copy/strings";
import { qk } from "../../../query/keys";
import { useBotNames } from "../../../services/folders";
import { issueWords, useChange, useSafetyCheck } from "../../../services/safety";
import { useAskCindro } from "../../../services/settings";
import * as c from "../connected/connected.css";
import { Fold, Said } from "./parts";
import * as s from "./safety.css";

const SEVERITY: Readonly<Record<string, number>> = { error: 0, warning: 1 };

/** Which section fixes each kind of problem. */
const FIXES: Readonly<Record<string, string>> = { reviewer: "reviewer", rules: "houseRules", access: "botPermissions" };

export function CheckSection({ open, onToggle, goTo }: { open: boolean; onToggle: () => void; goTo: (row: string) => void }) {
  const data = useSafetyCheck();
  const bots = useBotNames();
  const nameOf = (id: string) => bots.find((b) => b.id === id)?.name ?? copy.check.aBot;
  const client = useQueryClient();
  const ask = useAskCindro();
  const askFirst = useChange("policy.mode.set", [qk.policyMode(), qk.safety()]);
  const issues = [...(data?.issues ?? [])].sort((a, b) => (SEVERITY[a.severity] ?? 2) - (SEVERITY[b.severity] ?? 2));
  let line: string | undefined;
  if (data) {
    if (issues.length > 0) line = copy.check.count(issues.length);
    else line = data.operational ? copy.check.allGood : copy.check.notWorking;
  }
  return (
    <Fold
      row="safetyCheck"
      title={copy.titles.check}
      line={line}
      open={open}
      onToggle={onToggle}
      onRetry={() => { void client.invalidateQueries({ queryKey: qk.safetyCheck() }); }}
    >
      {issues.length > 0 && (
        <ul className={c.list} aria-label={copy.titles.check}>
          {issues.map((issue, i) => {
            const words = issueWords(issue, nameOf);
            const to = words.known ? FIXES[issue.recovery] : undefined;
            return (
              <li key={`${issue.code}:${issue.bot_id ?? ""}`} className={c.item}>
                <div className={c.itemText}>
                  <span className={c.itemName}>
                    <span className={s.severity} data-severity={issue.severity} aria-hidden="true" />
                    {words.title}
                  </span>
                  <span className={c.itemSub}>{words.detail}</span>
                </div>
                <div className={c.buttons}>
                  <button type="button" className={i === 0 ? c.primary : c.small} onClick={() => { if (to) goTo(to); else ask(words.title); }}>
                    {(to && copy.check.fix[issue.recovery]) ?? copy.check.fix.advanced}
                  </button>
                  {issue.code === "reviewer_inactive" && (
                    <button
                      type="button"
                      className={c.quiet}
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
