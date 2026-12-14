/**
 * House rules (P06): your rules in your words, each Never allow, Always ask or Allow without
 * asking. Check shows what a new rule clashes with before you add it; a rule opens in place to
 * change when it applies, turn it off or remove it; Earlier versions goes back to one. Each change
 * is a security change Core may hold.
 *
 * A rule goes back to Core whole, as Core listed it, with only the changed field changed: Core
 * replaces the rule with the same id, so a rule rebuilt from a few fields would lose its bot,
 * scope, expiry and exceptions (review fix).
 */
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { connected as common, safety as copy } from "../../../copy/strings";
import { type HouseRule, RULE_KINDS, type RuleIn, type RuleKind } from "../../../protocol/contractA/methods/safety";
import { qk } from "../../../query/keys";
import { type Change, kindOf, newRuleId, useChange, useHouseRules, useRulePreview, when, whole } from "../../../services/safety";
import * as c from "../connected/connected.css";
import { type Chip, Chips, Fold, Said } from "./parts";
import * as s from "./safety.css";

const REREAD = [qk.houseRules(), qk.safety()] as const;
const TONES: Readonly<Record<RuleKind, NonNullable<Chip<RuleKind>["tone"]>>> = { deny: "red", ask: "terra", allow: "green" };
/** Strongest first: Never allow beats Always ask, which beats Allow without asking. */
const ORDER: readonly RuleKind[] = ["deny", "ask", "allow"];
const KINDS: readonly Chip<RuleKind>[] = ORDER.filter((k) => RULE_KINDS.includes(k)).map((id) => ({ id, label: copy.rules.kinds[id] ?? id, tone: TONES[id] }));

export function RulesSection({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const data = useHouseRules();
  const client = useQueryClient();
  const set = useChange("constitution.set", REREAD);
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
          <Rules rules={data.rules} clashing={new Set(data.conflicts.flatMap((x) => x.rule_ids))} set={set} />
          <AddRule />
          <Earlier version={data.version} history={data.history} />
        </>
      )}
    </Fold>
  );
}

function Rules({ rules, clashing, set }: { rules: HouseRule[]; clashing: ReadonlySet<string>; set: Change<"constitution.set"> }) {
  const remove = useChange("constitution.remove", REREAD);
  const [opened, setOpened] = useState<string | undefined>(undefined);
  if (rules.length === 0) return null;
  return (
    <>
      <ul className={c.list} aria-label={copy.titles.rules}>
        {rules.map((r) => {
          const kind = kindOf(r);
          const on = r.enabled !== false;
          const isOpen = opened === r.id;
          return (
            <li key={r.id} className={c.item} aria-label={r.text}>
              <div className={c.itemHead}>
                <div className={c.itemText}>
                  <span className={c.itemName}>{r.text}</span>
                  <span className={s.tag}>
                    <span className={s.chipDot} data-tone={kind === "preference" ? undefined : TONES[kind]} aria-hidden="true" />
                    {copy.rules.kinds[kind] ?? kind}
                    {on ? "" : ` · ${copy.rules.off}`}
                  </span>
                  {clashing.has(r.id) && <span className={c.error}>{copy.rules.clash}</span>}
                </div>
                <button
                  type="button"
                  className={c.small}
                  aria-expanded={isOpen}
                  aria-label={isOpen ? copy.rules.closeRule(r.text) : copy.rules.openRule(r.text)}
                  onClick={() => { setOpened(isOpen ? undefined : r.id); }}
                >
                  {isOpen ? common.close : common.open}
                </button>
              </div>
              {isOpen && (
                <div className={c.fold}>
                  <Chips
                    label={copy.rules.when}
                    chips={KINDS}
                    value={kind === "preference" ? undefined : kind}
                    disabled={set.busy}
                    onChange={(k) => { void set.run({ rule: whole(r, { category: k }) }); }}
                  />
                  <div className={c.buttons}>
                    <button type="button" className={c.small} aria-disabled={set.busy || undefined} onClick={() => { if (!set.busy) void set.run({ rule: whole(r, { enabled: !on }) }); }}>
                      {on ? copy.rules.turnOff : copy.rules.turnOn}
                    </button>
                    <button
                      type="button"
                      className={c.quiet}
                      aria-label={copy.rules.remove(r.text)}
                      aria-disabled={remove.busy || undefined}
                      onClick={() => { if (!remove.busy) void remove.run({ id: r.id }); }}
                    >
                      {copy.rules.removeShort}
                    </button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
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
  // The new rule's id, named once: Check and Add send the same rule (Core refuses one without).
  const [id, setId] = useState(newRuleId);
  const preview = useRulePreview();
  const add = useChange("constitution.set", REREAD);
  const words = text.trim();
  const p = preview.state;
  const rule: RuleIn = { id, text: words, category: kind, enabled: true };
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
          <Chips label={copy.rules.when} chips={KINDS} value={kind} onChange={(k) => { setKind(k); preview.reset(); }} />
          <div className={c.buttons}>
            <button
              type="button"
              className={c.small}
              aria-disabled={!words || p?.kind === "checking" || undefined}
              onClick={() => { if (words && p?.kind !== "checking") void preview.check(rule); }}
            >
              {copy.rules.check}
            </button>
            <button
              type="button"
              className={c.primary}
              aria-disabled={!words || add.busy || undefined}
              onClick={() => {
                if (!words || add.busy) return;
                void add.run({ rule }).then((r) => {
                  if (r && !r.needs_approval) {
                    setText("");
                    setId(newRuleId());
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
              {p.conflicts.length === 0 ? <p className={c.good}>{copy.rules.noConflicts}</p> : p.conflicts.map((why, i) => <p key={`${String(i)}:${why}`} className={c.error}>{why}</p>)}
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
