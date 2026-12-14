/**
 * Routines (P02): the bot's routines from `schedule.list` (not the built-in briefing rows Chief of
 * staff owns). Each row is its name and when, its switch, and a ⋯ menu: Run now, Edit, Remove
 * (with Undo) and, on the host, a link routine's secret, which goes straight to the clipboard and
 * never shows. Cindro's page adds one; Core can't give a routine to another bot yet, so a
 * specialist's page puts the words in its chat.
 */
import { useState } from "react";
import { howItWorks as copy } from "../../../copy/strings";
import type { ScheduleRow } from "../../../protocol/contractA/methods/home";
import {
  type BotFacts,
  cronToWhen,
  hereZone,
  isLinkRoutine,
  routineField,
  useAddRoutine,
  useIsHost,
  useRoutine,
  useRoutines,
  useTellBot,
  type When,
  whenToCron,
  zoneOptions,
} from "../../../services/howitworks";
import { Toggle3 } from "../../../ui/Toggle3";
import * as p from "../panel.css";
import { Choices } from "./Choices";
import * as s from "./howitworks.css";
import { escCloses, useFirstFocus, useFold } from "./fold";
import { type MenuItem, Part, Refusal, RowMenu, Unfold } from "./Part";

/** A first view stays short: past this many routines, two show and the rest wait behind All. */
const SHORT = 3;
const FIRST = 2;

export function RoutinesPart({ bot }: { bot: BotFacts }) {
  const rows = useRoutines(bot.id, bot.exec);
  const [all, setAll] = useState(false);
  const add = useFold();
  const tell = useTellBot(bot.id);
  const long = (rows?.length ?? 0) > SHORT;
  const shown = long && !all ? rows?.slice(0, FIRST) : rows;
  return (
    <Part title={copy.parts.routines} row="routines">
      <ul className={p.list} aria-label={copy.routines.list(bot.name)}>
        {shown?.map((r) => <Row key={r.id} row={r} />)}
      </ul>
      {rows?.length === 0 && <p className={s.hint}>{copy.routines.none}</p>}
      {long && (
        <div className={s.buttons}>
          <button type="button" className={p.small} aria-expanded={all} onClick={() => { setAll((a) => !a); }}>
            {all ? copy.routines.fewer : copy.routines.all(rows?.length ?? 0)}
          </button>
        </div>
      )}
      {bot.exec ? (
        (!long || all) && (
          <>
            <div className={s.buttons}>
              <button id={add.id} type="button" className={p.small} aria-expanded={add.open} onClick={add.toggle}>
                {copy.routines.add}
              </button>
            </div>
            {add.open && <NewRoutine onDone={add.close} />}
          </>
        )
      ) : (
        <div className={s.buttons}>
          <p className={s.hint}>{copy.routines.tellInChat(bot.name)}</p>
          <button type="button" className={p.small} onClick={() => { tell(copy.routines.tellDraft); }}>
            {copy.routines.tell(bot.name)}
          </button>
        </div>
      )}
    </Part>
  );
}

function Row({ row }: { row: ScheduleRow }) {
  const host = useIsHost();
  const routine = useRoutine(row);
  const edit = useFold();
  const [confirm, setConfirm] = useState(false);
  const name = row.name ?? copy.routines.unnamed;
  const linkRoutine = isLinkRoutine(row);
  const enabled = row.enabled !== false;
  const when = linkRoutine ? copy.routines.link : !enabled ? copy.routines.off : row.next_run ? (row.next_run_display ?? "") : copy.routines.notScheduled;
  // Where its results land; Core's `target` is a routing id, never words, so it is not shown.
  const thread = routineField(row, "report_thread");
  const sub = thread ? copy.routines.reportsIn(when, thread) : when;
  const items: MenuItem[] = [
    { label: enabled ? copy.routines.runNow : copy.routines.runOnce, run: () => { void routine.runNow(); } },
    ...(linkRoutine && host ? [{ label: copy.routines.copySecret(name), run: routine.copySecret }] : []),
    { label: copy.routines.edit, run: edit.show },
    { label: copy.routines.remove, danger: true, run: () => { if (linkRoutine) setConfirm(true); else routine.remove(); } },
  ];
  return (
    <li className={s.item}>
      <div className={s.itemText} data-part="text">
        <Toggle3 label={name} value={enabled ? "on" : "off"} onChange={() => { if (!routine.busy) routine.toggle(); }} />
      </div>
      <div className={s.itemEnd}>
        <RowMenu name={name} label={copy.routines.more(name)} items={items} openerId={edit.id} />
      </div>
      {/* The second line runs the row's full width, under the ⋯ too, so a time reads on one line. */}
      <span className={`${s.itemSub} ${s.itemWide}`}>{sub}</span>
      {confirm && (
        <div className={`${s.editor} ${s.itemWide}`}>
          <p className={s.note}>{copy.routines.removeLink(name)}</p>
          <div className={s.buttons}>
            <button type="button" className={p.small} onClick={() => { setConfirm(false); routine.remove(); }}>
              {copy.routines.confirmRemove}
            </button>
            <button type="button" className={p.small} onClick={() => { setConfirm(false); }}>
              {copy.routines.keep}
            </button>
          </div>
        </div>
      )}
      {edit.open && (
        <div className={s.itemWide}>
          <EditRoutine row={row} save={routine.update} error={routine.error} code={routine.code} busy={routine.busy} onDone={() => { edit.close(); routine.clear(); }} />
        </div>
      )}
      {!edit.open && routine.error && (
        <div className={s.itemWide}>
          <Refusal error={routine.error} />
        </div>
      )}
    </li>
  );
}

const KINDS = ["daily", "weekdays", "every", "once"] as const;
type Kind = (typeof KINDS)[number] | "exact";

/** When, as chips (Every day, Weekdays, Every few minutes, Once), or other words under Other words…. */
function useWhen(start: When) {
  const [kind, setKind] = useState<Kind>(start.kind);
  const [at, setAt] = useState(start.kind === "daily" || start.kind === "weekdays" || start.kind === "once" ? start.at : "09:00");
  const [date, setDate] = useState(start.kind === "once" ? start.date : "");
  const [minutes, setMinutes] = useState(start.kind === "every" ? start.minutes : 60);
  const [words, setWords] = useState(start.kind === "exact" ? start.words : "");
  const [touched, setTouched] = useState(false);
  const touch = <T,>(set: (v: T) => void) => (v: T) => {
    setTouched(true);
    set(v);
  };
  const when = (): When => {
    switch (kind) {
      case "daily":
      case "weekdays":
        return { kind, at };
      case "every":
        return { kind, minutes };
      case "once":
        return { kind, date, at };
      case "exact":
        return { kind, words };
    }
  };
  return { kind, setKind: touch(setKind), at, setAt: touch(setAt), date, setDate: touch(setDate), minutes, setMinutes: touch(setMinutes), words, setWords: touch(setWords), touched, when };
}

function WhenFields({ w, zone, setZone }: { w: ReturnType<typeof useWhen>; zone: string; setZone: (z: string) => void }) {
  const zones = zoneOptions(zone);
  return (
    <>
      <div className={s.label}>
        <span className={s.caption}>{copy.routines.when}</span>
        <Choices label={copy.routines.when} options={KINDS.map((k) => ({ id: k, label: copy.routines.kinds[k] }))} value={w.kind === "exact" ? undefined : w.kind} onChange={w.setKind} />
        {w.kind !== "exact" && (
          <div className={s.buttons}>
            <button type="button" className={p.small} onClick={() => { w.setKind("exact"); }}>
              {copy.routines.otherWords}
            </button>
          </div>
        )}
      </div>
      <div className={s.pair}>
        {w.kind === "once" && (
          <label className={s.label}>
            {copy.routines.on}
            <input className={p.field} type="date" value={w.date} onChange={(e) => { w.setDate(e.target.value); }} />
          </label>
        )}
        {(w.kind === "daily" || w.kind === "weekdays" || w.kind === "once") && (
          <label className={s.label}>
            {copy.routines.at}
            <input className={p.field} type="time" value={w.at} onChange={(e) => { w.setAt(e.target.value); }} />
          </label>
        )}
        {w.kind === "every" && (
          <label className={s.label}>
            {copy.routines.minutes}
            <input className={p.field} type="number" min={1} value={w.minutes} onChange={(e) => { w.setMinutes(Number(e.target.value)); }} />
          </label>
        )}
        {w.kind === "exact" && (
          <label className={s.label}>
            {copy.routines.exactWords}
            <input className={p.field} value={w.words} placeholder={copy.routines.exactHint} onChange={(e) => { w.setWords(e.target.value); }} />
          </label>
        )}
        <label className={s.label}>
          {copy.routines.tz}
          <select className={p.field} value={zone} onChange={(e) => { setZone(e.target.value); }}>
            {zones.map((z) => (
              <option key={z.value} value={z.value}>
                {z.here ? copy.zoneHere(z.value) : z.value}
              </option>
            ))}
          </select>
        </label>
      </div>
    </>
  );
}

/** Core's words for a refusal; a time it can't read gets plain words and an example too. */
function SaveError({ error, code }: { error: string | undefined; code: string | undefined }) {
  if (!error) return null;
  return (
    <div role="alert" className={s.editor}>
      {code === "schedule_error" && <p className={s.error}>{copy.routines.badTime}</p>}
      <p className={code === "schedule_error" ? s.hint : s.error}>{error}</p>
    </div>
  );
}

function EditRoutine({
  row,
  save,
  error,
  code,
  busy,
  onDone,
}: {
  row: ScheduleRow;
  save: ReturnType<typeof useRoutine>["update"];
  error: string | undefined;
  code: string | undefined;
  busy: boolean;
  onDone: () => void;
}) {
  const cron = routineField(row, "cron");
  const startTz = routineField(row, "tz");
  const [name, setName] = useState(row.name ?? "");
  const [what, setWhat] = useState(routineField(row, "prompt"));
  const [zone, setZone] = useState(startTz || hereZone());
  const w = useWhen(cronToWhen(cron));
  const first = useFirstFocus<HTMLInputElement>();
  const linkRoutine = isLinkRoutine(row);
  const submit = async () => {
    // Only what changed: a link routine keeps its trigger (Core refuses `webhook` in an update).
    const params: { name?: string; cron?: string; tz?: string; prompt?: string } = {};
    if (name.trim() && name.trim() !== (row.name ?? "")) params.name = name.trim();
    if (what.trim() !== routineField(row, "prompt")) params.prompt = what.trim();
    if (!linkRoutine && w.touched && whenToCron(w.when()) !== cron) params.cron = whenToCron(w.when());
    if (!linkRoutine && zone !== (startTz || hereZone())) params.tz = zone;
    if (Object.keys(params).length === 0 || (await save(params))) onDone();
  };
  return (
    <Unfold>
      <fieldset className={s.editor} aria-label={copy.routines.editor(row.name ?? copy.routines.unnamed)} onKeyDown={escCloses(onDone)}>
        <label className={s.label}>
          {copy.routines.name}
          <input ref={first} className={p.field} value={name} onChange={(e) => { setName(e.target.value); }} />
        </label>
        {!linkRoutine && <WhenFields w={w} zone={zone} setZone={setZone} />}
        <label className={s.label}>
          {copy.routines.what}
          <textarea className={p.area} rows={3} value={what} onChange={(e) => { setWhat(e.target.value); }} />
        </label>
        <SaveError error={error} code={code} />
        <div className={s.buttons}>
          <button type="button" className={p.primary} disabled={busy || !what.trim()} onClick={() => { void submit(); }}>
            {copy.routines.save}
          </button>
          <button type="button" className={p.small} onClick={onDone}>
            {copy.routines.cancel}
          </button>
        </div>
      </fieldset>
    </Unfold>
  );
}

function NewRoutine({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState("");
  const [what, setWhat] = useState("");
  const [zone, setZone] = useState(hereZone);
  const [missing, setMissing] = useState(false);
  const w = useWhen({ kind: "daily", at: "09:00" });
  const routine = useAddRoutine();
  const first = useFirstFocus<HTMLInputElement>();
  const add = async () => {
    if (!name.trim() || !what.trim()) {
      setMissing(true);
      return;
    }
    setMissing(false);
    if (await routine.add({ name: name.trim(), cron: whenToCron(w.when()), tz: zone, prompt: what.trim() })) onDone();
  };
  return (
    <Unfold>
      <fieldset className={s.editor} aria-label={copy.routines.form} onKeyDown={escCloses(onDone)}>
        <label className={s.label}>
          {copy.routines.name}
          <input ref={first} className={p.field} value={name} onChange={(e) => { setName(e.target.value); }} />
        </label>
        <WhenFields w={w} zone={zone} setZone={setZone} />
        <label className={s.label}>
          {copy.routines.what}
          <textarea className={p.area} rows={3} value={what} onChange={(e) => { setWhat(e.target.value); }} />
        </label>
        {missing && (
          <p className={s.error} role="alert">
            {copy.routines.needed}
          </p>
        )}
        <SaveError error={routine.error} code={routine.code} />
        <div className={s.buttons}>
          <button type="button" className={p.primary} disabled={routine.busy} onClick={() => { void add(); }}>
            {copy.routines.addButton}
          </button>
          <button type="button" className={p.small} onClick={onDone}>
            {copy.routines.cancel}
          </button>
        </div>
      </fieldset>
    </Unfold>
  );
}
