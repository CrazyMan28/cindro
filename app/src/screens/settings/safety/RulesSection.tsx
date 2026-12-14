/**
 * House rules (P06): your rules in your words, each Always ask, Allow without asking or Never
 * allow. Check shows what a new rule clashes with before you add it; a rule can be switched off or
 * removed; Earlier versions goes back to one. Each change is a security change Core may hold.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { safety as copy } from "../../../copy/strings";
import { type HouseRule, RULE_KINDS, type RuleKind } from "../../../protocol/contractA/methods/safety";
import { qk } from "../../../query/keys";
import { newRuleId, useChange, useHouseRules, useRulePreview, when } from "../../../services/safety";
import * as c from "../connected/connected.css";
import { Fold, Said, type Step, Steps } from "./parts";
import * as s from "./safety.css";

const REREAD = [qk.houseRules(), qk.safety()] as const;
const KINDS: readonly Step<RuleKind>[] = RULE_KINDS.map((id) => ({ id, label: copy.rules.kinds[id] ?? id }));
const kindOf = (k: string): RuleKind => (RULE_KINDS as readonly string[]).includes(k) ? (k as RuleKind) : "ask";
/** Only what a rule is: Core adds its own fields to what it lists. */
const bare = (r: HouseRule) => ({ id: r.id, text: r.text, category: kindOf(r.category), enabled: r.enabled });

export function RulesSection({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const data = useHouseRules();
  const client = useQueryClient();
  let line: string | undefined;
  if (data) line = data.rules.length > 0 ? copy.rules.count(data.rules.length) : copy.rules.none;
  return (
    <Fold
      row="houseRules"
      title={copy.titles.rules}
      line={line}
      open={open}
      onToggle={onToggle}
      onRetry={() => { void client.invalidateQueries({ queryKey: qk.houseRules() }); }}
    >
      {data && (
        <>
          <Rules rules={data.rules} clashing={new Set(data.conflicts.flatMap((x) => x.rule_ids))} />
          <AddRule />
          <Earlier version={data.version} history={data.history} />
        </>
      )}
    </Fold>
  );
}

function Rules({ rules, clashing }: { rules: HouseRule[]; clashing: ReadonlySet<string> }) {
  const set = useChange("constitution.set", REREAD);
  const remove = useChange("constitution.remove", REREAD);
  const busy = set.busy || remove.busy;
  if (rules.length === 0) return null;
  return (
    <>
      <ul className={c.list} aria-label={copy.titles.rules}>
        {rules.map((r) => (
          <li key={r.id} className={c.item}>
            <div className={c.itemHead}>
              <div className={c.itemText}>
                <span className={c.itemName}>{r.text}</span>
                <span className={c.itemSub}>{copy.rules.kinds[r.category] ?? r.category}</span>
                {clashing.has(r.id) && <span className={c.error}>{copy.rules.clash}</span>}
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={r.enabled}
                aria-label={copy.rules.use(r.text)}
                aria-disabled={busy || undefined}
                className={c.switchTrack}
                onClick={() => { if (!busy) void set.run({ rule: { ...bare(r), enabled: !r.enabled } }); }}
              >
                <span className={c.switchKnob} />
              </button>
            </div>
            <div className={c.buttons}>
              <button
                type="button"
                className={c.quiet}
                aria-label={copy.rules.remove(r.text)}
                aria-disabled={busy || undefined}
                onClick={() => { if (!busy) void remove.run({ id: r.id }); }}
              >
                {copy.rules.removeShort}
              </button>
            </div>
          </li>
        ))}
      </ul>
      <Said outcome={set.outcome} onAgain={set.again} />
      <Said outcome={remove.outcome} onAgain={remove.again} />
    </>
  );
}

function AddRule() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [kind, setKind] = useState<RuleKind>("ask");
  const preview = useRulePreview();
  const add = useChange("constitution.set", REREAD);
  const words = text.trim();
  const p = preview.state;
  return (
    <>
      <div className={c.buttons}>
        <button type="button" className={c.small} aria-expanded={open} onClick={() => { setOpen((o) => !o); }}>
          {copy.rules.add}
        </button>
      </div>
      {open && (
        <div className={c.form}>
          <label className={c.label}>
            {copy.rules.rule}
            <textarea
              className={s.textarea}
              value={text}
              placeholder={copy.rules.ruleHint}
              rows={2}
              onChange={(e) => {
                setText(e.target.value);
                preview.reset();
              }}
            />
          </label>
          <p className={c.subhead}>{copy.rules.when}</p>
          <Steps label={copy.rules.when} steps={KINDS} value={kind} onChange={(k) => { setKind(k); preview.reset(); }} />
          <div className={c.buttons}>
            <button
              type="button"
              className={c.small}
              aria-disabled={!words || p?.kind === "checking" || undefined}
              onClick={() => { if (words && p?.kind !== "checking") void preview.check(words, kind); }}
            >
              {copy.rules.check}
            </button>
            <button
              type="button"
              className={c.primary}
              aria-disabled={!words || add.busy || undefined}
              onClick={() => {
                if (!words || add.busy) return;
                void add.run({ rule: { id: newRuleId(), text: words, category: kind, enabled: true } }).then((r) => {
                  if (r && !r.needs_approval) {
                    setText("");
                    preview.reset();
                  }
                });
              }}
            >
              {copy.rules.addIt}
            </button>
          </div>
          {p?.kind === "checking" && <p className={s.progress} role="status">{copy.rules.checking}</p>}
          {p?.kind === "error" && <p className={c.error} role="status">{p.why}</p>}
          {p?.kind === "done" && (
            <div className={c.itemText} role="status">
              {p.conflicts.length === 0 ? <p className={c.good}>{copy.rules.noConflicts}</p> : p.conflicts.map((why) => <p key={why} className={c.error}>{why}</p>)}
              <p className={c.hint}>{copy.rules.order}</p>
            </div>
          )}
          <Said outcome={add.outcome} onAgain={add.again} />
        </div>
      )}
    </>
  );
}

function Earlier({ version, history }: { version: number; history: { version: number; at: number }[] }) {
  const [open, setOpen] = useState(false);
  const back = useChange("constitution.rollback", REREAD);
  const older = history.filter((h) => h.version < version).sort((a, b) => b.version - a.version);
  if (older.length === 0) return null;
  return (
    <>
      <div className={c.buttons}>
        <button type="button" className={c.quiet} aria-expanded={open} onClick={() => { setOpen((o) => !o); }}>
          {copy.rules.earlier}
        </button>
      </div>
      {open && (
        <ul className={c.list} aria-label={copy.rules.earlier}>
          {older.map((h) => (
            <li key={h.version} className={c.item}>
              <div className={c.itemHead}>
                <span className={c.itemSub}>{copy.rules.version(h.version, when(h.at))}</span>
                <button
                  type="button"
                  className={c.small}
                  aria-label={copy.rules.goBack(h.version)}
                  aria-disabled={back.busy || undefined}
                  onClick={() => { if (!back.busy) void back.run({ version: h.version }); }}
                >
                  {copy.rules.goBackShort}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Said outcome={back.outcome} onAgain={back.again} />
    </>
  );
}
