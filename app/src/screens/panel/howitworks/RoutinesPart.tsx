/**
 * Routines (P02): the bot's routines from `schedule.list` (not the built-in briefing rows Chief of
 * staff owns). Switch, Run now, and under each row's More: Edit and Remove (with Undo). Cindro's
 * page adds one; Core can't give a routine to another bot yet, so a specialist's page says to tell
 * it in chat. A link routine's secret goes straight to the clipboard on the host, never on screen.
 */
import { useState } from "react";
import { howItWorks as copy } from "../../../copy/strings";
import type { ScheduleRow } from "../../../protocol/contractA/methods/home";
import { type BotFacts, isLinkRoutine, timeZones, useCaller, useCopySecret, useIsHost, useRefetchRoutines, useRoutines, useUndoToast, type When, whenToCron } from "../../../services/howitworks";
import { useToasts } from "../../../services/services";
import * as p from "../panel.css";
import { Choices } from "./Choices";
import * as s from "./howitworks.css";
import { Part } from "./Part";

type Obj = Record<string, unknown>;
const field = (r: ScheduleRow, k: string) => {
  const v = (r as Obj)[k];
  return typeof v === "string" ? v : "";
};

export function RoutinesPart({ bot }: { bot: BotFacts }) {
  const rows = useRoutines(bot.id, bot.exec);
  const [adding, setAdding] = useState(false);
  return (
    <Part title={copy.parts.routines}>
      <ul className={p.list} aria-label={copy.routines.list(bot.name)}>
        {rows?.map((r) => <Row key={r.id} row={r} />)}
      </ul>
      {rows?.length === 0 && <p className={s.hint}>{copy.routines.none}</p>}
      {bot.exec ? (
        adding ? (
          <NewRoutine onDone={() => { setAdding(false); }} />
        ) : (
          <div className={s.buttons}>
            <button type="button" className={p.small} aria-expanded={false} onClick={() => { setAdding(true); }}>
              {copy.routines.add}
            </button>
          </div>
        )
      ) : (
        <p className={s.hint}>{copy.routines.tellInChat(bot.name)}</p>
      )}
    </Part>
  );
}

function Row({ row }: { row: ScheduleRow }) {
  const { show } = useToasts();
  const host = useIsHost();
  const copySecret = useCopySecret();
  const call = useCaller();
  const refetch = useRefetchRoutines();
  const undoToast = useUndoToast();
  const [more, setMore] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const name = row.name ?? row.id;
  const linkRoutine = isLinkRoutine(row);
  const enabled = row.enabled !== false;
  const sub = linkRoutine ? copy.routines.link : row.next_run ? (row.next_run_display ?? "") : copy.routines.notScheduled;

  const toggle = async () => {
    await call.run("schedule.set_enabled", { id: row.id, enabled: !enabled });
    refetch();
  };
  const runNow = async () => {
    const r = await call.run("schedule.run_now", { id: row.id });
    show(r?.ok ? copy.routines.started(name) : copy.routines.notRun(name));
  };
  const remove = async () => {
    const r = await call.run("schedule.remove", { id: row.id });
    if (!r) return;
    refetch();
    if (linkRoutine) return;
    const again = { name, cron: field(row, "cron"), prompt: field(row, "prompt"), enabled, ...(field(row, "tz") ? { tz: field(row, "tz") } : {}) };
    undoToast(copy.routines.removed(name), { method: "schedule.create", params: again }, refetch);
  };

  return (
    <li className={s.item}>
      <div className={s.itemText}>
        <span>{name}</span>
        <span className={s.itemSub}>{sub}</span>
      </div>
      <div className={s.buttons}>
        <button type="button" role="switch" aria-checked={enabled} aria-label={name} className={s.switchTrack} disabled={call.busy} onClick={() => { void toggle(); }}>
          <span className={s.switchKnob} />
        </button>
        {linkRoutine && host && (
          <button type="button" className={p.small} aria-label={copy.routines.copySecret(name)} onClick={() => { void copySecret(row.id); }}>
            {copy.routines.copySecretShort}
          </button>
        )}
        <button type="button" className={p.small} aria-label={copy.routines.run(name)} disabled={call.busy} onClick={() => { void runNow(); }}>
          {copy.routines.runShort}
        </button>
        <button type="button" className={p.small} aria-label={copy.routines.more(name)} aria-expanded={more} onClick={() => { setMore((m) => !m); }}>
          {copy.parts.more}
        </button>
      </div>
      {more && !editing && (
        <div className={`${s.buttons} ${s.itemWide}`}>
          <button type="button" className={p.small} onClick={() => { setEditing(true); }}>
            {copy.routines.edit}
          </button>
          <button type="button" className={p.small} onClick={() => { if (linkRoutine) setConfirm(true); else void remove(); }}>
            {copy.routines.remove}
          </button>
        </div>
      )}
      {confirm && (
        <div className={`${s.editor} ${s.itemWide}`}>
          <p className={s.note}>{copy.routines.removeLink(name)}</p>
          <div className={s.buttons}>
            <button type="button" className={p.small} onClick={() => { setConfirm(false); void remove(); }}>
              {copy.routines.confirmRemove}
            </button>
            <button type="button" className={p.small} onClick={() => { setConfirm(false); }}>
              {copy.routines.keep}
            </button>
          </div>
        </div>
      )}
      {editing && <EditRoutine row={row} onDone={() => { setEditing(false); setMore(false); }} />}
      {call.error && <p className={`${s.error} ${s.itemWide}`} role="alert">{call.error}</p>}
    </li>
  );
}

function EditRoutine({ row, onDone }: { row: ScheduleRow; onDone: () => void }) {
  const [name, setName] = useState(row.name ?? "");
  const [words, setWords] = useState(field(row, "cron"));
  const [what, setWhat] = useState(field(row, "prompt"));
  const call = useCaller();
  const refetch = useRefetchRoutines();
  const save = async () => {
    // A link routine keeps its trigger: Core refuses `webhook` through an update.
    const params = isLinkRoutine(row) ? { id: row.id, name: name.trim(), prompt: what.trim() } : { id: row.id, name: name.trim(), cron: words.trim(), prompt: what.trim() };
    const r = await call.run("schedule.update", params, { reason: copy.routines.reason(row.name ?? row.id) });
    if (!r) return;
    refetch();
    onDone();
  };
  return (
    <fieldset className={`${s.editor} ${s.itemWide}`} aria-label={copy.routines.edit}>
      <label className={s.label}>
        {copy.routines.name}
        <input className={p.field} value={name} onChange={(e) => { setName(e.target.value); }} />
      </label>
      {!isLinkRoutine(row) && (
        <label className={s.label}>
          {copy.routines.exactWords}
          <input className={p.field} value={words} placeholder={copy.routines.exactHint} onChange={(e) => { setWords(e.target.value); }} />
        </label>
      )}
      <label className={s.label}>
        {copy.routines.what}
        <textarea className={p.area} rows={3} value={what} onChange={(e) => { setWhat(e.target.value); }} />
      </label>
      {call.error && <p className={s.error} role="alert">{call.error}</p>}
      <div className={s.buttons}>
        <button type="button" className={p.primary} disabled={call.busy || !what.trim()} onClick={() => { void save(); }}>
          {copy.routines.save}
        </button>
        <button type="button" className={p.small} onClick={onDone}>
          {copy.routines.cancel}
        </button>
      </div>
    </fieldset>
  );
}

const KINDS = ["daily", "weekdays", "every", "once", "exact"] as const;
type Kind = (typeof KINDS)[number];

function NewRoutine({ onDone }: { onDone: () => void }) {
  const zones = timeZones();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<Kind>("daily");
  const [at, setAt] = useState("09:00");
  const [date, setDate] = useState("");
  const [minutes, setMinutes] = useState(60);
  const [words, setWords] = useState("");
  const [tz, setTz] = useState(zones.here);
  const [what, setWhat] = useState("");
  const [missing, setMissing] = useState(false);
  const call = useCaller();
  const refetch = useRefetchRoutines();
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
  const add = async () => {
    if (!name.trim() || !what.trim()) {
      setMissing(true);
      return;
    }
    setMissing(false);
    const r = await call.run("schedule.create", { name: name.trim(), cron: whenToCron(when()), tz, prompt: what.trim(), enabled: true });
    if (!r) return;
    refetch();
    onDone();
  };
  return (
    <fieldset className={s.editor} aria-label={copy.routines.form}>
      <label className={s.label}>
        {copy.routines.name}
        <input className={p.field} value={name} onChange={(e) => { setName(e.target.value); }} />
      </label>
      <div className={s.label}>
        <span>{copy.routines.when}</span>
        <Choices label={copy.routines.when} options={KINDS.map((k) => ({ id: k, label: copy.routines.kinds[k] }))} value={kind} onChange={setKind} />
      </div>
      <div className={s.pair}>
        {kind === "once" && (
          <label className={s.label}>
            {copy.routines.on}
            <input className={p.field} type="date" value={date} onChange={(e) => { setDate(e.target.value); }} />
          </label>
        )}
        {(kind === "daily" || kind === "weekdays" || kind === "once") && (
          <label className={s.label}>
            {copy.routines.at}
            <input className={p.field} type="time" value={at} onChange={(e) => { setAt(e.target.value); }} />
          </label>
        )}
        {kind === "every" && (
          <label className={s.label}>
            {copy.routines.minutes}
            <input className={p.field} type="number" min={1} value={minutes} onChange={(e) => { setMinutes(Number(e.target.value)); }} />
          </label>
        )}
        {kind === "exact" && (
          <label className={s.label}>
            {copy.routines.exactWords}
            <input className={p.field} value={words} placeholder={copy.routines.exactHint} onChange={(e) => { setWords(e.target.value); }} />
          </label>
        )}
        <label className={s.label}>
          {copy.routines.tz}
          <select className={p.field} value={tz} onChange={(e) => { setTz(e.target.value); }}>
            {zones.all.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className={s.label}>
        {copy.routines.what}
        <textarea className={p.area} rows={3} value={what} onChange={(e) => { setWhat(e.target.value); }} />
      </label>
      {missing && <p className={s.error} role="alert">{copy.routines.needed}</p>}
      {call.error && <p className={s.error} role="alert">{call.error}</p>}
      <div className={s.buttons}>
        <button type="button" className={p.primary} disabled={call.busy} onClick={() => { void add(); }}>
          {copy.routines.addButton}
        </button>
        <button type="button" className={p.small} onClick={onDone}>
          {copy.routines.cancel}
        </button>
      </div>
    </fieldset>
  );
}
