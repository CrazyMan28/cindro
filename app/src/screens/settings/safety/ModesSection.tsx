/**
 * How much bots do alone (P06): four steps, least to most, with what each means in an example.
 * Moving between steps saves nothing; Use this does (`policy.mode.set`), and a change Core holds
 * waits for your OK. Each bot can follow everyone or have its own step.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { safety as copy } from "../../../copy/strings";
import type { PolicyBot } from "../../../protocol/contractA/methods/safety";
import { qk } from "../../../query/keys";
import { useBotNames } from "../../../services/folders";
import { botName, useChange, usePolicyMode } from "../../../services/safety";
import * as c from "../connected/connected.css";
import { Fold, Said, type Step, Steps } from "./parts";
import * as s from "./safety.css";

/** Least to most a bot does alone. */
const ORDER = ["Read-only", "Ask", "Auto", "Run Everything"] as const;
const STEPS: readonly Step<string>[] = ORDER.map((id) => ({ id, label: copy.modes.words[id] ?? id }));
const REREAD = [qk.policyMode(), qk.safety()] as const;

export function ModesSection({ open, onToggle, goTo }: { open: boolean; onToggle: () => void; goTo: (row: string) => void }) {
  const data = usePolicyMode();
  const client = useQueryClient();
  const line = data ? (copy.modes.words[data.mode] ?? data.mode) : undefined;
  return (
    <Fold
      row="botPermissions"
      title={copy.titles.modes}
      line={line}
      open={open}
      onToggle={onToggle}
      onRetry={() => { void client.invalidateQueries({ queryKey: qk.policyMode() }); }}
    >
      {data && <Modes mode={data.mode} bots={data.bots} goTo={goTo} />}
    </Fold>
  );
}

function Modes({ mode, bots, goTo }: { mode: string; bots: PolicyBot[]; goTo: (row: string) => void }) {
  const [picked, setPicked] = useState<string | undefined>(undefined);
  const [each, setEach] = useState(false);
  const change = useChange("policy.mode.set", REREAD);
  // While a change waits for your OK the ladder shows what was asked and can't move; otherwise it
  // follows Core's step until you move it (review fix: never re-apply a step Core no longer has).
  const asked = change.busy && change.pending && !change.pending.bot_id ? change.pending.mode : undefined;
  const choice = asked ?? picked ?? mode;
  const example = copy.modes.examples[choice];
  const same = choice === mode;
  return (
    <>
      <Steps label={copy.titles.modes} steps={STEPS} value={choice} disabled={change.busy} onChange={(id) => { if (!change.busy) setPicked(id); }} />
      {example && <p className={s.example}>{example}</p>}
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
        <button type="button" className={c.quiet} aria-expanded={each} onClick={() => { setEach((e) => !e); }}>
          {copy.modes.eachBot}
        </button>
      </div>
      <Said outcome={change.outcome} onAgain={change.again} />
      {change.outcome.kind === "failed" && change.outcome.code === "rules_require_reviewer" && (
        <div className={c.buttons}>
          <button type="button" className={c.small} onClick={() => { goTo("houseRules"); }}>
            {copy.modes.lookAtRules}
          </button>
        </div>
      )}
      {each && <EachBot bots={bots} />}
    </>
  );
}

function EachBot({ bots }: { bots: PolicyBot[] }) {
  const names = useBotNames();
  const change = useChange("policy.mode.set", REREAD);
  return (
    <div className={c.form}>
      {bots.map((b) => {
        const own = b.inherits_global || !b.override ? "inherit" : b.override;
        const name = botName(b, names);
        const word = copy.modes.words[b.effective_mode];
        const narrowed = own !== "inherit" && b.effective_mode && b.effective_mode !== own && word;
        return (
          <div key={b.id} className={s.botRow}>
            <div className={c.itemText}>
              <span className={c.itemName}>{name}</span>
              {narrowed && <span className={c.itemSub}>{copy.modes.narrowed(name, word)}</span>}
            </div>
            <select
              className={s.select}
              aria-label={name}
              value={own}
              onChange={(e) => { void change.run({ mode: e.target.value, bot_id: b.id }); }}
            >
              <option value="inherit">{copy.modes.same}</option>
              {STEPS.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </select>
          </div>
        );
      })}
      <Said outcome={change.outcome} onAgain={change.again} />
    </div>
  );
}
