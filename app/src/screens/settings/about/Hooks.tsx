/**
 * Hooks (P07, Core's own computer only): your own commands Core runs at moments like "before a
 * tool runs". Each in plain words with its command; Test runs it with an empty input and says what
 * happened; Remove sends its event and place; Add a hook takes when, what it matches and the
 * command. A command may hold secrets: it is shown here but never kept or logged.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { about as copy, vault } from "../../../copy/strings";
import { qk } from "../../../query/keys";
import { eventLabel, useHookAdd, useHookRemove, useHooks, useHookTest } from "../../../services/about";
import * as c from "../connected/connected.css";
import { Fold, Said } from "../safety/parts";

interface Row {
  event: string;
  index: number;
  matcher: string;
  commands: string[];
}

export function HooksSection({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const client = useQueryClient();
  const q = useHooks(true);
  const rows: Row[] = [];
  for (const [event, groups] of Object.entries(q.data?.hooks ?? {})) {
    groups.forEach((g, index) => { rows.push({ event, index, matcher: g.matcher, commands: g.hooks.map((h) => h.command) }); });
  }
  const line = q.data ? copy.hooks.count(rows.length) : undefined;
  return (
    <Fold row="hooks" title={copy.hooks.title} line={line} open={open} onToggle={onToggle} onRetry={() => { void client.invalidateQueries({ queryKey: qk.hooks() }); }}>
      <HooksBody rows={rows} events={q.data?.events ?? []} />
    </Fold>
  );
}

function testWords(r: { ran_any: boolean; blocked: boolean; block_reason: string }): string {
  if (!r.ran_any) return copy.hooks.didntRun;
  return r.blocked ? copy.hooks.blocked(r.block_reason) : copy.hooks.ran;
}

function HooksBody({ rows, events }: { rows: readonly Row[]; events: readonly string[] }) {
  const test = useHookTest();
  const remove = useHookRemove();
  const [adding, setAdding] = useState(false);
  return (
    <>
      <p className={c.hint}>{copy.hooks.hint}</p>
      <ul className={c.list} aria-label={copy.hooks.list}>
        {rows.map((r, i) => (
          <li key={`${r.event}-${String(r.index)}`} className={c.item}>
            <div className={c.itemHead}>
              <div className={c.itemText}>
                <h5 className={c.itemName}>{copy.hooks.what(eventLabel(r.event), r.matcher)}</h5>
                {r.commands.map((cmd, j) => (
                  <code key={String(j)} className={c.itemSub}>
                    {cmd}
                  </code>
                ))}
              </div>
              <div className={c.buttons}>
                <button
                  type="button"
                  className={c.small}
                  aria-label={copy.hooks.test(i + 1)}
                  aria-disabled={test.busy || undefined}
                  onClick={() => { if (!test.busy) void test.run({ event: r.event, match_key: r.matcher, input: {} }); }}
                >
                  {copy.hooks.testLabel}
                </button>
                <button
                  type="button"
                  className={c.quiet}
                  aria-label={copy.hooks.removeThing(i + 1)}
                  aria-disabled={remove.busy || undefined}
                  onClick={() => { if (!remove.busy) void remove.run({ event: r.event, index: r.index }); }}
                >
                  {copy.hooks.removeLabel}
                </button>
              </div>
            </div>
          </li>
        ))}
      </ul>
      {test.result && test.outcome.kind === "saved" ? (
        <p className={test.result.blocked ? c.waiting : c.good} role="status">
          {testWords(test.result)}
        </p>
      ) : (
        <Said outcome={test.outcome} onAgain={test.again} />
      )}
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

function AddHook({ events, onDone }: { events: readonly string[]; onDone: () => void }) {
  const add = useHookAdd();
  const list = events.length > 0 ? events : Object.keys(copy.hooks.events);
  const [event, setEvent] = useState(list[0] ?? "PreToolUse");
  const [matcher, setMatcher] = useState("");
  const [command, setCommand] = useState("");
  const ready = command.trim() !== "" && !add.busy;
  const send = async () => {
    if (!ready) return;
    const r = await add.run({ event, matcher: matcher.trim(), command: command.trim(), timeout: 60, network: false, allow_write: [] });
    if (r) onDone();
  };
  return (
    <fieldset className={c.form}>
      <legend className={c.legend}>{copy.hooks.add}</legend>
      <label className={c.label}>
        {copy.hooks.when}
        <select className={c.input} value={event} onChange={(e) => { setEvent(e.target.value); }}>
          {list.map((ev) => (
            <option key={ev} value={ev}>
              {eventLabel(ev)}
            </option>
          ))}
        </select>
      </label>
      <label className={c.label}>
        {copy.hooks.matches}
        <input className={c.input} value={matcher} onChange={(e) => { setMatcher(e.target.value); }} />
      </label>
      <p className={c.hint}>{copy.hooks.matchesHint}</p>
      <label className={c.label}>
        {copy.hooks.command}
        <input className={c.input} value={command} autoComplete="off" spellCheck={false} onChange={(e) => { setCommand(e.target.value); }} />
      </label>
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
