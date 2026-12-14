/**
 * Quiet hours (P01, Core's modes): what's on right now and a hand switch, the times Cindro
 * changes modes by itself (in plain words), adding a time, and a new mode of your own.
 */
import { useId, useState } from "react";
import { settings, you as t } from "../../../copy/strings";
import { coreWords } from "../../../services/onboarding";
import { useActiveMode } from "../../../services/status";
import {
  ruleWords,
  useModeActions,
  useModes,
  type ReachLevel,
} from "../../../services/you";
import { Segmented } from "../../../ui/Segmented";
import { Section } from "./Section";
import * as s from "./you.css";

type Length = "hour" | "until";
const LENGTHS = [
  { id: "until" as const, label: t.untilChange },
  { id: "hour" as const, label: t.forHour },
];
const LEVELS = (["low", "normal", "high", "critical"] as const).map((id) => ({
  id,
  label: t.reachLevels[id] ?? id,
}));

function AddTime({
  modes,
  fail,
}: {
  modes: { name: string; label: string }[];
  fail: (e: unknown) => void;
}) {
  const act = useModeActions();
  const ids = { mode: useId(), from: useId(), to: useId() };
  const choices = modes.filter((m) => m.name !== "normal");
  const [mode, setMode] = useState<string | undefined>(undefined);
  const [days, setDays] = useState<number[]>([]);
  const [from, setFrom] = useState("22:00");
  const [to, setTo] = useState("07:00");
  const chosen = mode ?? choices[0]?.name ?? "";
  const toggle = (d: number) => {
    setDays((xs) =>
      xs.includes(d)
        ? xs.filter((x) => x !== d)
        : [...xs, d].sort((a, b) => a - b),
    );
  };
  return (
    <fieldset className={s.fieldset}>
      <legend className={s.legend}>{t.addTime}</legend>
      <div className={s.line}>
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
      <div className={s.line}>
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
            onChange={(e) => {
              setTo(e.currentTarget.value);
            }}
          />
        </span>
        <button
          type="button"
          className={s.primary}
          disabled={!chosen || !from || !to}
          onClick={() => {
            const rule = {
              id: `t_${Date.now().toString(36)}`,
              mode: chosen,
              kind: "schedule" as const,
              days,
              start: from,
              end: to,
            };
            act.addRule(rule).then(() => {
              setDays([]);
            }, fail);
          }}
        >
          {t.add}
        </button>
      </div>
    </fieldset>
  );
}

function NewMode({ fail }: { fail: (e: unknown) => void }) {
  const act = useModeActions();
  const nameId = useId();
  const [label, setLabel] = useState("");
  const [allow, setAllow] = useState<ReachLevel>("high");
  return (
    <fieldset className={s.fieldset}>
      <legend className={s.legend}>{t.newMode}</legend>
      <div className={s.line}>
        <label className={s.label} htmlFor={nameId}>
          {t.modeName}
        </label>
        <input
          id={nameId}
          className={s.input}
          value={label}
          onChange={(e) => {
            setLabel(e.currentTarget.value);
          }}
        />
      </div>
      <div className={s.field}>
        <span className={s.label}>{t.reach}</span>
        <Segmented<ReachLevel>
          label={t.reach}
          options={LEVELS}
          value={allow}
          onChange={setAllow}
        />
      </div>
      <div className={s.line}>
        <button
          type="button"
          className={s.primary}
          disabled={!label.trim() || label.trim().toLowerCase() === "normal"}
          onClick={() => {
            act.define(label, allow).then(() => {
              setLabel("");
            }, fail);
          }}
        >
          {t.addMode}
        </button>
      </div>
    </fieldset>
  );
}

export function QuietSection() {
  const list = useModes();
  const active = useActiveMode();
  const act = useModeActions();
  const [length, setLength] = useState<Length>("until");
  const [error, setError] = useState<string | undefined>(undefined);
  const fail = (e: unknown) => {
    setError(coreWords(e));
  };
  const modes = (list?.modes ?? []).map((m) => ({
    name: m.name,
    label: m.label ?? m.name,
  }));
  if (!modes.some((m) => m.name === "normal"))
    modes.unshift({ name: "normal", label: "Normal" });
  const labelOf = (name: string) =>
    modes.find((m) => m.name === name)?.label ?? name;
  const now = active ? active.mode || "normal" : undefined;
  return (
    <Section row="quiet" title={settings.rows.quiet.label}>
      <div className={s.field}>
        <span className={s.label}>{t.rightNow}</span>
        <Segmented
          label={t.rightNow}
          options={modes.map((m) => ({ id: m.name, label: m.label }))}
          value={now}
          onChange={(mode) => {
            setError(undefined);
            act.switchTo(mode, length === "hour").catch(fail);
          }}
        />
        <Segmented<Length>
          label={t.howLong}
          options={LENGTHS}
          value={length}
          onChange={setLength}
        />
      </div>
      <div className={s.field}>
        <span className={s.label}>{t.times}</span>
        {list && list.rules.length === 0 && (
          <p className={s.note}>{t.noTimes}</p>
        )}
        <ul className={s.rules}>
          {(list?.rules ?? []).map((r) => {
            const words = ruleWords(r, labelOf(r.mode), t);
            return (
              <li key={r.id} className={s.rule}>
                <span>{words}</span>
                <button
                  type="button"
                  className={s.small}
                  aria-label={t.remove(words)}
                  onClick={() => {
                    act.removeRule(r.id).catch(fail);
                  }}
                >
                  {t.removeShort}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      <AddTime modes={modes} fail={fail} />
      <NewMode fail={fail} />
      {error && (
        <p className={s.refusal} role="status">
          {error}
        </p>
      )}
    </Section>
  );
}
