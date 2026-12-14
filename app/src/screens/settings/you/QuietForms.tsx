/**
 * The two Quiet hours forms (P01), each closed until asked: Add a time (a mode on some days between
 * two times; From and To must differ, since Core never fires a rule whose start is its end) and New
 * mode (a name in any script and what still reaches you; an existing name asks "This will: …").
 * Esc closes a form without closing the sheet; Core's refusals show inside the form.
 */
import { useId, useState, type KeyboardEvent } from "react";
import { you as t } from "../../../copy/strings";
import { modeName, useModeActions, youWords, type ReachLevel } from "../../../services/you";
import { Button } from "../../../ui/Button";
import { Segmented } from "../../../ui/Segmented";
import { Refusal } from "./Refusal";
import * as s from "./you.css";

export interface ModeChoice {
  name: string;
  label: string;
}

const LEVELS = (["low", "normal", "high", "critical"] as const).map((id) => ({
  id,
  label: t.reachLevels[id] ?? id,
}));

/** Esc closes the form only, never the whole sheet. */
const escCloses = (close: () => void) => (e: KeyboardEvent<HTMLElement>) => {
  if (e.key !== "Escape") return;
  e.preventDefault();
  e.stopPropagation();
  close();
};

export function AddTime({ modes, onDone }: { modes: readonly ModeChoice[]; onDone: () => void }) {
  const act = useModeActions();
  const ids = { mode: useId(), days: useId(), hint: useId(), from: useId(), to: useId(), same: useId() };
  const choices = modes.filter((m) => m.name !== "normal");
  const [mode, setMode] = useState<string | undefined>(undefined);
  const [days, setDays] = useState<number[]>([]);
  const [from, setFrom] = useState("22:00");
  const [to, setTo] = useState("07:00");
  const [error, setError] = useState<string | undefined>(undefined);
  const chosen = mode ?? choices[0]?.name ?? "";
  const same = !!from && from === to;
  const toggle = (d: number) => {
    setDays((xs) => (xs.includes(d) ? xs.filter((x) => x !== d) : [...xs, d].sort((a, b) => a - b)));
  };
  const add = () => {
    setError(undefined);
    const rule = { id: `t_${Date.now().toString(36)}`, mode: chosen, kind: "schedule" as const, days, start: from, end: to };
    act.addRule(rule).then(onDone, (e: unknown) => {
      setError(youWords(e));
    });
  };
  return (
    <fieldset className={s.fieldset} onKeyDown={escCloses(onDone)}>
      <legend className={s.legend}>{t.addTime}</legend>
      <div className={s.field}>
        <label className={s.label} htmlFor={ids.mode}>
          {t.mode}
        </label>
        <select
          id={ids.mode}
          className={s.input}
          value={chosen}
          onChange={(e) => {
            setMode(e.currentTarget.value);
          }}
        >
          {choices.map((m) => (
            <option key={m.name} value={m.name}>
              {m.label}
            </option>
          ))}
        </select>
      </div>
      <div className={s.field}>
        <span id={ids.days} className={s.label}>
          {t.daysLabel}
        </span>
        <div role="group" aria-labelledby={ids.days} aria-describedby={days.length === 0 ? ids.hint : undefined} className={s.dayGrid}>
          {t.days.map((d, i) => (
            <button
              key={d}
              type="button"
              className={s.day}
              aria-pressed={days.includes(i + 1)}
              onClick={() => {
                toggle(i + 1);
              }}
            >
              {d}
            </button>
          ))}
        </div>
        {days.length === 0 && (
          <p id={ids.hint} className={s.note}>
            {t.everyDayHint}
          </p>
        )}
      </div>
      <div className={s.timeLine}>
        <span className={s.field}>
          <label className={s.label} htmlFor={ids.from}>
            {t.from}
          </label>
          <input
            id={ids.from}
            className={s.input}
            type="time"
            value={from}
            aria-describedby={same ? ids.same : undefined}
            onChange={(e) => {
              setFrom(e.currentTarget.value);
            }}
          />
        </span>
        <span className={s.field}>
          <label className={s.label} htmlFor={ids.to}>
            {t.to}
          </label>
          <input
            id={ids.to}
            className={s.input}
            type="time"
            value={to}
            aria-describedby={same ? ids.same : undefined}
            onChange={(e) => {
              setTo(e.currentTarget.value);
            }}
          />
        </span>
      </div>
      {same && (
        <p id={ids.same} className={s.note}>
          {t.sameTime}
        </p>
      )}
      {error && <Refusal text={error} />}
      <div className={s.line}>
        <Button variant="primary" disabled={!chosen || !from || !to || same} onClick={add}>
          {t.add}
        </Button>
        <Button variant="quiet" onClick={onDone}>
          {t.cancel}
        </Button>
      </div>
    </fieldset>
  );
}

export function NewMode({ modes, onDone }: { modes: readonly ModeChoice[]; onDone: () => void }) {
  const act = useModeActions();
  const ids = { name: useId(), reach: useId() };
  const [label, setLabel] = useState("");
  const [allow, setAllow] = useState<ReachLevel>("high");
  const [asking, setAsking] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const name = modeName(label);
  const define = () => {
    setAsking(undefined);
    setError(undefined);
    act.define(label, allow).then(onDone, (e: unknown) => {
      setError(youWords(e));
    });
  };
  const go = () => {
    const taken = modes.find((m) => m.name === name);
    if (taken) setAsking(taken.label);
    else define();
  };
  return (
    <fieldset className={s.fieldset} onKeyDown={escCloses(onDone)}>
      <legend className={s.legend}>{t.newMode}</legend>
      <div className={s.field}>
        <label className={s.label} htmlFor={ids.name}>
          {t.modeName}
        </label>
        <input
          id={ids.name}
          className={s.input}
          value={label}
          onChange={(e) => {
            setLabel(e.currentTarget.value);
            setAsking(undefined);
          }}
        />
      </div>
      <div className={s.field}>
        <span id={ids.reach} className={s.question}>
          {t.reach}
        </span>
        <Segmented<ReachLevel> labelledBy={ids.reach} variant="chips" options={LEVELS} value={allow} onChange={setAllow} />
      </div>
      {asking && (
        <div className={s.ask} role="group" aria-label={t.modeTaken(asking)}>
          <p className={s.cardTitle}>{t.modeTaken(asking)}</p>
          <span className={s.line}>
            <Button variant="danger" onClick={define}>
              {t.confirmChange(asking)}
            </Button>
            <Button
              variant="quiet"
              onClick={() => {
                setAsking(undefined);
              }}
            >
              {t.keep}
            </Button>
          </span>
        </div>
      )}
      {error && <Refusal text={error} />}
      <div className={s.line}>
        <Button variant="primary" disabled={!name || name === "normal" || !!asking} onClick={go}>
          {t.addMode}
        </Button>
        <Button variant="quiet" onClick={onDone}>
          {t.cancel}
        </Button>
      </div>
    </fieldset>
  );
}
