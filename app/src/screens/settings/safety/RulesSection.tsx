/**
 * House rules (P06): your rules in your words, each Never allow, Always ask or Allow without
 * asking. Check shows what a new rule clashes with before you add it; a rule opens in place to
 * change when it applies, turn it off or remove it; Earlier versions goes back to one. Each change
 * is a security change Core may hold.
 *
 * A rule goes back to Core whole, as Core listed it, with only the changed field changed: Core
 * replaces the rule with the same id, so a rule rebuilt from a few fields would lose its bot,
 * scope, expiry and exceptions (review fix). Remove and Turn off offer Undo, which puts the rule
 * back whole; a clash names the other rule; an earlier version says who made it and what going
 * back does.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { connected as common, safety as copy } from "../../../copy/strings";
import { type HouseRule, RULE_KINDS, type RuleIn, type RuleKind } from "../../../protocol/contractA/methods/safety";
import { qk } from "../../../query/keys";
import { useUndoToast } from "../../../services/howitworks";
import { useBotNames } from "../../../services/folders";
import { type Change, isHeldReply, kindOf, newRuleId, useChange, useHouseRules, useRulePreview, when, whole } from "../../../services/safety";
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
  // One change for every rule edit and Add: a held one shows once, where it was made.
  const set = useChange("constitution.set", REREAD);
  const [from, setFrom] = useState<"rule" | "add">("rule");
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
          <Rules rules={data.rules} clashing={clashMap(data.conflicts)} set={set} shown={from === "rule"} onSet={() => { setFrom("rule"); }} />
          <AddRule rules={data.rules} add={set} shown={from === "add"} onAdd={() => { setFrom("add"); }} />
          <Earlier version={data.version} history={data.history} rules={data.rules} />
        </>
      )}
    </Fold>
  );
}

/** Each rule's id → the ids of the rules it clashes with. */
function clashMap(conflicts: readonly { rule_ids: string[] }[]): ReadonlyMap<string, string[]> {
  const out = new Map<string, string[]>();
  for (const x of conflicts) for (const id of x.rule_ids) out.set(id, [...(out.get(id) ?? []), ...x.rule_ids.filter((o) => o !== id)]);
  return out;
}

const textOf = (rules: readonly HouseRule[], id: string): string | undefined => rules.find((r) => r.id === id)?.text;

function Rules({
  rules,
  clashing,
  set,
  shown,
  onSet,
}: {
  rules: HouseRule[];
  clashing: ReadonlyMap<string, string[]>;
  set: Change<"constitution.set">;
  /** Whether the last rule change was made here (not by Add). */
  shown: boolean;
  onSet: () => void;
}) {
  const remove = useChange("constitution.remove", REREAD);
  const client = useQueryClient();
  const undo = useUndoToast();
  const [opened, setOpened] = useState<string | undefined>(undefined);
  const [setWords, setSetWords] = useState<string | undefined>(undefined);
  if (rules.length === 0) return null;
  const reread = () => { for (const k of REREAD) void client.invalidateQueries({ queryKey: k }); };
  const putBack = (r: HouseRule) => ({ method: "constitution.set" as const, params: { rule: whole(r, {}) } });
  const toggle = (r: HouseRule, on: boolean) => {
    setSetWords(on ? copy.rules.turnedOff : copy.rules.backOn);
    onSet();
    void set.run({ rule: whole(r, { enabled: !on }) }).then((res) => {
      if (on && res && !isHeldReply(res)) undo(copy.rules.turnedOffThing(r.text), putBack(r), reread);
    });
  };
  const drop = (r: HouseRule) => {
    void remove.run({ id: r.id }).then((res) => {
      if (res && !isHeldReply(res)) undo(copy.rules.removedThing(r.text), putBack(r), reread);
    });
  };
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
                  {(clashing.get(r.id) ?? []).map((other) => (
                    <span key={other} className={c.error}>
                      {textOf(rules, other) ? copy.rules.clashWith(textOf(rules, other) ?? "") : copy.rules.clash}
                    </span>
                  ))}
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
                    onChange={(k) => {
                      setSetWords(undefined);
                      onSet();
                      void set.run({ rule: whole(r, { category: k }) });
                    }}
                  />
                  <div className={c.buttons}>
                    <button type="button" className={c.small} aria-disabled={set.busy || undefined} onClick={() => { if (!set.busy) toggle(r, on); }}>
                      {on ? copy.rules.turnOff : copy.rules.turnOn}
                    </button>
                    <button
                      type="button"
                      className={c.quiet}
                      aria-label={copy.rules.remove(r.text)}
                      aria-disabled={remove.busy || undefined}
                      onClick={() => { if (!remove.busy) drop(r); }}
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
      {shown && <Said outcome={set.outcome} onAgain={set.again} savedWords={setWords} />}
      <Said outcome={remove.outcome} onAgain={remove.again} savedWords={copy.rules.removed} />
    </>
  );
}

function AddRule({ rules, add, shown, onAdd }: { rules: readonly HouseRule[]; add: Change<"constitution.set">; shown: boolean; onAdd: () => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [kind, setKind] = useState<RuleKind>("ask");
  // The new rule's id, named once: Check and Add send the same rule (Core refuses one without).
  const [id, setId] = useState(newRuleId);
  const preview = useRulePreview();
  const words = text.trim();
  const p = preview.state;
  const rule: RuleIn = { id, text: words, category: kind, enabled: true };
  const named = p?.kind === "done" ? p.clashes.flatMap((x) => textOf(rules, x) ?? []) : [];
  // A held Add that lands later clears the form too, so a second Add can't make a copy (review fix).
  const [cleared, setCleared] = useState<string | undefined>(undefined);
  const landed = add.outcome.kind === "saved" && add.pending?.rule.id === id ? id : undefined;
  if (landed && landed !== cleared) {
    setCleared(landed);
    setText("");
    setId(newRuleId());
    preview.reset();
  }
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
                onAdd();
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
              {p.clashes.length === 0 && <p className={c.good}>{copy.rules.noConflicts}</p>}
              {named.map((text) => (
                <p key={text} className={c.error}>
                  {copy.rules.clashWith(text)}
                </p>
              ))}
              {p.clashes.length > 0 && named.length === 0 && <p className={c.error}>{copy.rules.clash}</p>}
              <p className={c.hint}>{copy.rules.order}</p>
            </div>
          )}
          {shown && <Said outcome={add.outcome} onAgain={add.again} />}
        </div>
      )}
    </>
  );
}

interface Version {
  version: number;
  at: number;
  by: string;
  rules: HouseRule[];
}

/** What going back to `then` does to the rules you have now. */
function goingBack(then: readonly HouseRule[], now: readonly HouseRule[]): string {
  const key = (r: HouseRule) => `${r.id}\u0000${r.text}`;
  const had = new Set(then.map(key));
  const has = new Set(now.map(key));
  const dropped = now.filter((r) => !had.has(key(r))).map((r) => r.text);
  const added = then.filter((r) => !has.has(key(r))).map((r) => r.text);
  return dropped.length || added.length ? copy.rules.goingBack(dropped, added) : copy.rules.same;
}

function Earlier({ version, history, rules }: { version: number; history: Version[]; rules: readonly HouseRule[] }) {
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState<number | undefined>(undefined);
  const back = useChange("constitution.rollback", REREAD);
  const bots = useBotNames();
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
          {older.map((h) => {
            const bot = bots.find((b) => b.id === h.by);
            return (
              <li key={h.version} className={c.item}>
                <div className={c.itemHead}>
                  <div className={c.itemText}>
                    <span className={bot ? s.byBot : c.itemSub}>{copy.rules.versionBy(h.version, bot?.name ?? copy.rules.you, when(h.at))}</span>
                    <span className={c.itemSub}>{goingBack(h.rules, rules)}</span>
                  </div>
                  <button
                    type="button"
                    className={c.small}
                    aria-label={copy.rules.goBack(h.version)}
                    aria-disabled={back.busy || undefined}
                    onClick={() => {
                      if (back.busy) return;
                      setTo(h.version);
                      void back.run({ version: h.version });
                    }}
                  >
                    {copy.rules.goBackShort}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <Said outcome={back.outcome} onAgain={back.again} {...(to === undefined ? {} : { savedWords: copy.rules.backTo(to) })} />
    </>
  );
}
