/**
 * Hooks (P07, under Advanced, Core's own computer only): your own commands Core runs at moments
 * like "before a tool runs". Each in plain words with its command; Test runs every hook for that
 * moment matching a sample tool name taken from its matcher, and says what happened in its row;
 * Remove says what it will do first; Add a hook takes when, what it matches, the command, how
 * long it may run and whether it may use the internet. A command may hold secrets: it is shown
 * here but never kept or logged.
 */
import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Trash2 } from "lucide-react";
import { useState } from "react";
import { about as copy, vault } from "../../../copy/strings";
import { qk } from "../../../query/keys";
import { eventLabel, sampleFor, useHookAdd, useHookRemove, useHooks, useHookTest } from "../../../services/about";
import * as c from "../connected/connected.css";
import { Said } from "../safety/parts";
import { InnerFold } from "../vault/InnerFold";
import { Switch } from "../vault/Passwords";
import * as v from "../vault/vault.css";

interface Row {
  event: string;
  index: number;
  matcher: string;
  commands: string[];
}

/** How long a hook may run, in seconds (Core's default is 60). */
const TIMEOUTS = [10, 30, 60, 120, 300] as const;

export function HooksFold({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const client = useQueryClient();
  const q = useHooks(true);
  const rows: Row[] = [];
  for (const [event, groups] of Object.entries(q.data?.hooks ?? {})) {
    groups.forEach((g, index) => { rows.push({ event, index, matcher: g.matcher, commands: g.hooks.map((h) => h.command) }); });
  }
  return (
    <InnerFold
      row="hooks"
      title={copy.hooks.title}
      line={q.data ? copy.hooks.count(rows.length) : undefined}
      failed={q.isError ? copy.cantRead(copy.hooks.title.toLowerCase()) : undefined}
      onRetry={() => { void client.invalidateQueries({ queryKey: qk.hooks() }); }}
      open={open}
      onToggle={onToggle}
    >
      <HooksBody rows={rows} events={q.data?.events ?? []} />
    </InnerFold>
  );
}

function testWords(r: { ran_any: boolean; blocked: boolean; block_reason: string }): string {
  if (!r.ran_any) return copy.hooks.didntRun;
  return r.blocked ? copy.hooks.blocked(r.block_reason) : copy.hooks.ran;
}

function HooksBody({ rows, events }: { rows: readonly Row[]; events: readonly string[] }) {
  const test = useHookTest();
  const remove = useHookRemove();
  const [tested, setTested] = useState<{ key: string; sample: string } | undefined>(undefined);
  const [removing, setRemoving] = useState<string | undefined>(undefined);
  const [adding, setAdding] = useState(false);
  return (
    <>
      <p className={c.hint}>{copy.hooks.hint}</p>
      {rows.length === 0 && <p className={c.hint}>{copy.hooks.none}</p>}
      <ul className={c.list} aria-label={copy.hooks.list}>
        {rows.map((r, i) => {
          const key = `${r.event}-${String(r.index)}`;
          const mine = tested?.key === key;
          const confirming = removing === key;
          return (
            <li key={key} className={c.item}>
              <div className={v.row}>
                <div className={v.rowText}>
                  <span className={c.itemName}>{copy.hooks.what(eventLabel(r.event), r.matcher)}</span>
                  {r.commands.map((cmd, j) => (
                    <code key={String(j)} className={`${c.itemSub} ${v.mono}`}>
                      {cmd}
                    </code>
                  ))}
                </div>
                <div className={v.rowEnd}>
                  <button
                    type="button"
                    className={c.small}
                    aria-label={copy.hooks.test(i + 1)}
                    aria-disabled={test.busy || undefined}
                    onClick={() => {
                      if (test.busy) return;
                      const sample = sampleFor(r.matcher);
                      setTested({ key, sample });
                      void test.run({ event: r.event, match_key: sample, input: {} });
                    }}
                  >
                    {copy.hooks.testLabel}
                  </button>
                  <button
                    type="button"
                    className={v.icon}
                    aria-expanded={confirming}
                    aria-label={copy.hooks.removeThing(i + 1)}
                    onClick={() => { setRemoving(confirming ? undefined : key); }}
                  >
                    <Trash2 className={v.glyph} aria-hidden="true" />
                  </button>
                </div>
              </div>
              {mine &&
                (test.result && test.outcome.kind === "saved" ? (
                  <div className={c.itemText} role="status">
                    <span className={test.result.blocked ? c.waiting : c.good}>{testWords(test.result)}</span>
                    <span className={c.hint}>{copy.hooks.testedWith(tested.sample)}</span>
                  </div>
                ) : (
                  <Said outcome={test.outcome} onAgain={test.again} savedWords={copy.hooks.testHeld} />
                ))}
              {confirming && (
                <>
                  <p className={c.line}>{copy.hooks.removeEffect(eventLabel(r.event))}</p>
                  <div className={c.buttons}>
                    <button
                      type="button"
                      className={c.danger}
                      aria-disabled={remove.busy || undefined}
                      onClick={() => {
                        if (remove.busy) return;
                        setRemoving(undefined);
                        void remove.run({ event: r.event, index: r.index });
                      }}
                    >
                      {copy.hooks.remove}
                    </button>
                    <button type="button" className={c.quiet} onClick={() => { setRemoving(undefined); }}>
                      {vault.cancel}
                    </button>
                  </div>
                </>
              )}
            </li>
          );
        })}
      </ul>
      <Said outcome={remove.outcome} onAgain={remove.again} />
      {adding ? (
        <AddHook events={events} onDone={() => { setAdding(false); }} />
      ) : (
        <div className={c.buttons}>
          <button type="button" className={c.small} onClick={() => { setAdding(true); }}>
            {copy.hooks.add}
          </button>
        </div>
      )}
    </>
  );
}

function Select({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: readonly { id: string; label: string }[] }) {
  return (
    <label className={c.label}>
      {label}
      <span className={v.selectWrap}>
        <select className={v.select} value={value} onChange={(e) => { onChange(e.target.value); }}>
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
        <ChevronDown className={v.selectIcon} aria-hidden="true" />
      </span>
    </label>
  );
}

function AddHook({ events, onDone }: { events: readonly string[]; onDone: () => void }) {
  const add = useHookAdd();
  const list = events.length > 0 ? events : Object.keys(copy.hooks.events);
  const [event, setEvent] = useState(list[0] ?? "PreToolUse");
  const [matcher, setMatcher] = useState("");
  const [command, setCommand] = useState("");
  const [timeout, setTimeout_] = useState("60");
  const [network, setNetwork] = useState(false);
  const ready = command.trim() !== "" && !add.busy;
  const send = async () => {
    if (!ready) return;
    const r = await add.run({ event, matcher: matcher.trim(), command: command.trim(), timeout: Number(timeout), network, allow_write: [] });
    if (r) onDone();
  };
  return (
    <fieldset className={c.form}>
      <legend className={c.legend}>{copy.hooks.add}</legend>
      <Select label={copy.hooks.when} value={event} onChange={setEvent} options={list.map((ev) => ({ id: ev, label: eventLabel(ev) }))} />
      <label className={c.label}>
        {copy.hooks.matches}
        <input className={`${c.input} ${v.mono}`} value={matcher} autoComplete="off" spellCheck={false} onChange={(e) => { setMatcher(e.target.value); }} />
      </label>
      <p className={c.hint}>{copy.hooks.matchesHint}</p>
      <label className={c.label}>
        {copy.hooks.command}
        <input className={`${c.input} ${v.mono}`} value={command} autoComplete="off" spellCheck={false} onChange={(e) => { setCommand(e.target.value); }} />
      </label>
      <Select label={copy.hooks.stopsAfter} value={timeout} onChange={setTimeout_} options={TIMEOUTS.map((n) => ({ id: String(n), label: copy.hooks.seconds(n) }))} />
      <Switch label={copy.hooks.internet} name={copy.hooks.internet} on={network} onFlip={() => { setNetwork((n) => !n); }} />
      <div className={c.buttons}>
        <button type="button" className={c.primary} aria-disabled={!ready || undefined} onClick={() => { void send(); }}>
          {copy.hooks.addButton}
        </button>
        <button type="button" className={c.quiet} onClick={onDone}>
          {vault.cancel}
        </button>
      </div>
      <Said outcome={add.outcome} onAgain={add.again} />
    </fieldset>
  );
}
