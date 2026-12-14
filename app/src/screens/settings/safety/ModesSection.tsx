/**
 * How much bots do alone (P06): four steps, least to most, always open under the Safety check,
 * with what each means in an example. Moving between steps saves nothing; Use this, which shows
 * once the choice differs, does (`policy.mode.set`), and a change Core holds waits for your OK. A
 * bot with its own step is one line here: its page holds the choice (BRIEF §2 rule 2).
 */
import { useQueryClient } from "@tanstack/react-query";
import { motion as m } from "motion/react";
import { useState } from "react";
import { safety as copy } from "../../../copy/strings";
import type { PolicyBot } from "../../../protocol/contractA/methods/safety";
import { motion } from "../../../design/motion";
import { qk } from "../../../query/keys";
import { useBotNames } from "../../../services/folders";
import { botName, MODE_ORDER, useChange, useOpenBot, usePolicyMode, useReviewer } from "../../../services/safety";
import { Skeleton } from "../../../ui/Skeleton";
import * as c from "../connected/connected.css";
import { Section } from "../you/Section";
import { Said, type Step, Steps } from "./parts";
import * as s from "./safety.css";

const STEPS: readonly Step<string>[] = MODE_ORDER.map((id) => ({ id, label: copy.modes.words[id] ?? id }));
const REREAD = [qk.policyMode(), qk.safety()] as const;
/** The example cross-fades as the choice moves (a fade, so reduced motion needs nothing else). */
const FADES = { opacity: 0 };
const SHOWN = { opacity: 1 };

export function ModesSection({ goTo }: { goTo: (row: string) => void }) {
  const data = usePolicyMode();
  const client = useQueryClient();
  return (
    <Section row="botPermissions" title={copy.titles.modes}>
      <Skeleton loading={!data} onRetry={() => { void client.invalidateQueries({ queryKey: qk.policyMode() }); }} lines={4}>
        {data && <Modes mode={data.mode} bots={data.bots} goTo={goTo} />}
      </Skeleton>
    </Section>
  );
}

function Modes({ mode, bots, goTo }: { mode: string; bots: PolicyBot[]; goTo: (row: string) => void }) {
  const [picked, setPicked] = useState<string | undefined>(undefined);
  const change = useChange("policy.mode.set", REREAD);
  const reviewer = useReviewer();
  // While a change waits for your OK the ladder shows what was asked and can't move; otherwise it
  // follows Core's step until you move it (review fix: never re-apply a step Core no longer has).
  const asked = change.busy && change.pending && !change.pending.bot_id ? change.pending.mode : undefined;
  const choice = asked ?? picked ?? mode;
  const noReviewer = choice === "Auto" && reviewer !== undefined && reviewer.state !== "active";
  const example = noReviewer ? copy.modes.autoNoReviewer : copy.modes.examples[choice];
  const same = choice === mode;
  return (
    <>
      <Steps label={copy.titles.modes} steps={STEPS} value={choice} disabled={change.busy} onChange={(id) => { if (!change.busy) setPicked(id); }} />
      {example && (
        <m.p key={example} className={s.example} initial={FADES} animate={SHOWN} transition={motion.fade}>
          {example}
        </m.p>
      )}
      {(!same || change.busy) && (
        <div className={c.buttons}>
          <button
            type="button"
            className={c.primary}
            aria-disabled={change.busy || same || undefined}
            onClick={() => {
              if (change.busy || same) return;
              void change.run({ mode: choice }).then(() => { setPicked(undefined); });
            }}
          >
            {copy.modes.use}
          </button>
        </div>
      )}
      <Said outcome={change.outcome} onAgain={change.again} />
      {change.outcome.kind === "failed" && change.outcome.code === "rules_require_reviewer" && (
        <div className={c.buttons}>
          <button type="button" className={c.small} onClick={() => { goTo("houseRules"); }}>
            {copy.modes.lookAtRules}
          </button>
        </div>
      )}
      <OwnSteps bots={bots} />
    </>
  );
}

/** The bots with their own step: one line, and the first one's page. */
function OwnSteps({ bots }: { bots: PolicyBot[] }) {
  const names = useBotNames();
  const openBot = useOpenBot();
  const own = bots.filter((b) => !b.inherits_global && b.override);
  const first = own[0];
  if (!first) return null;
  return (
    <div className={c.buttons}>
      <p className={c.hint}>{copy.modes.ownStep(own.map((b) => botName(b, names)))}</p>
      <button type="button" className={c.quiet} onClick={() => { openBot(first.id); }}>
        {copy.modes.openBot(botName(first, names))}
      </button>
    </div>
  );
}
