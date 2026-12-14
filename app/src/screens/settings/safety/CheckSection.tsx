/**
 * Safety check (P06): Core's own look at your setup (`security.overview`), first in Safety. With
 * nothing wrong it is one line, All good. With problems it is a needs-you strip: the most
 * serious one, in the app's words, with its fix as the one lead (the section that fixes it, the
 * bot's page, or Ask Cindro), and See all for the rest. With no Safety reviewer, Ask first
 * instead is offered too. Core's own texts use internal words, so problems show by their code.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { safety as copy } from "../../../copy/strings";
import type { SecurityIssue } from "../../../protocol/contractA/methods/safety";
import { qk } from "../../../query/keys";
import { useBotNames } from "../../../services/folders";
import { issueWords, useChange, useOpenBot, useSafetyCheck } from "../../../services/safety";
import { useAskCindro } from "../../../services/settings";
import { Skeleton } from "../../../ui/Skeleton";
import * as c from "../connected/connected.css";
import { Section } from "../you/Section";
import { Said } from "./parts";
import * as s from "./safety.css";

const SEVERITY: Readonly<Record<string, number>> = { error: 0, warning: 1 };

/** Which section fixes each kind of problem; a bot's own problem is fixed on its page. */
const FIXES: Readonly<Record<string, string>> = { reviewer: "reviewer", rules: "houseRules", access: "botPermissions" };

export function CheckSection({ goTo }: { goTo: (row: string) => void }) {
  const data = useSafetyCheck();
  const client = useQueryClient();
  const [all, setAll] = useState(false);
  const issues = [...(data?.issues ?? [])].sort((a, b) => (SEVERITY[a.severity] ?? 2) - (SEVERITY[b.severity] ?? 2));
  const [first, ...rest] = issues;
  return (
    <Section row="safetyCheck" title={copy.titles.check}>
      <Skeleton loading={!data} onRetry={() => { void client.invalidateQueries({ queryKey: qk.safetyCheck() }); }} lines={1}>
        {data && !first && <p className={data.operational ? c.good : c.error}>{data.operational ? copy.check.allGood : copy.check.notWorking}</p>}
        {first && (
          <div className={s.strip} data-severity={first.severity}>
            <p className={s.stripCount}>{copy.check.count(issues.length)}</p>
            <Issue issue={first} lead goTo={goTo} />
            {rest.length > 0 && (
              <>
                {all && (
                  <ul className={c.list} aria-label={copy.titles.check}>
                    {rest.map((issue) => (
                      <li key={`${issue.code}:${issue.bot_id ?? ""}`} className={s.stripItem}>
                        <Issue issue={issue} goTo={goTo} />
                      </li>
                    ))}
                  </ul>
                )}
                <div className={c.buttons}>
                  <button type="button" className={c.quiet} aria-expanded={all} onClick={() => { setAll((x) => !x); }}>
                    {all ? copy.check.seeLess : copy.check.seeAll(issues.length)}
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </Skeleton>
    </Section>
  );
}

function Issue({ issue, lead = false, goTo }: { issue: SecurityIssue; lead?: boolean; goTo: (row: string) => void }) {
  const bots = useBotNames();
  const ask = useAskCindro();
  const openBot = useOpenBot();
  const askFirst = useChange("policy.mode.set", [qk.policyMode(), qk.safety()]);
  const bot = issue.bot_id ? bots.find((b) => b.id === issue.bot_id) : undefined;
  const words = issueWords(issue, (id) => bots.find((b) => b.id === id)?.name ?? copy.check.aBot);
  const to = words.known && !bot ? FIXES[issue.recovery] : undefined;
  let fix = copy.check.fix.advanced ?? "";
  if (bot && words.known) fix = copy.check.openBot(bot.name);
  else if (to) fix = copy.check.fix[issue.recovery] ?? fix;
  const onFix = () => {
    if (bot && words.known) openBot(bot.id);
    else if (to) goTo(to);
    else ask(words.title);
  };
  return (
    <>
      <div className={c.itemText}>
        <span className={c.itemName}>
          <span className={s.severity} data-severity={issue.severity} aria-hidden="true" />
          {words.title}
        </span>
        <span className={c.itemSub}>{words.detail}</span>
      </div>
      <div className={c.buttons}>
        <button type="button" className={lead ? c.primary : c.small} onClick={onFix}>
          {fix}
        </button>
        {issue.code === "reviewer_inactive" && (
          <button type="button" className={c.quiet} aria-disabled={askFirst.busy || undefined} onClick={() => { if (!askFirst.busy) void askFirst.run({ mode: "Ask" }); }}>
            {copy.check.askFirst}
          </button>
        )}
      </div>
      {/* The step ladder just below says a held change's wait (the wait is shared); this says the rest. */}
      {askFirst.outcome.kind !== "waiting" && <Said outcome={askFirst.outcome} onAgain={askFirst.again} />}
    </>
  );
}
