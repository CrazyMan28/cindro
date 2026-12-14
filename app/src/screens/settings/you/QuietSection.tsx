/**
 * Quiet hours (P01, Core's modes): what's on right now, why and until when, with a hand switch that
 * shows at once and offers Undo; How long only for a mode you turned on; the times Cindro changes
 * modes by itself in plain words (Remove offers Undo); and, closed until asked, Add a time, New
 * mode, or saying it to Cindro instead. Refusals show next to what failed.
 */
import { AnimatePresence, motion as m } from "motion/react";
import { Fragment, useEffect, useId, useRef, useState } from "react";
import { settings, you as t } from "../../../copy/strings";
import { motion } from "../../../design/motion";
import { useAskCindro } from "../../../services/settings";
import { useActiveMode } from "../../../services/status";
import { ruleBack, ruleParts, useModeActions, useModes, useUndoToast, youWords, type ActiveMode } from "../../../services/you";
import { Button } from "../../../ui/Button";
import { Segmented } from "../../../ui/Segmented";
import { AddTime, NewMode, type ModeChoice } from "./QuietForms";
import { Refusal } from "./Refusal";
import { Section } from "./Section";
import * as s from "./you.css";

type Length = "hour" | "until";
const LENGTHS = [
  { id: "until" as const, label: t.untilChange },
  { id: "hour" as const, label: t.forHour },
];

/** A time of day in the user's own clock ("10:00 PM" or "22:00"), kept on one line. */
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const oneLine = (x: string) => x.replace(/ /g, " ");
const clockAt = (ms: number) => oneLine(timeFmt.format(new Date(ms)));
const clockOf = (min: number) => oneLine(timeFmt.format(new Date(2000, 0, 1, Math.floor(min / 60), min % 60)));

/** "Sleep · scheduled · until 7:00 AM", or what starts next while nothing is on. */
function statusLine(active: ActiveMode | undefined, labelOf: (name: string) => string): string | undefined {
  if (!active) return undefined;
  const mode = active.mode || "normal";
  if (mode === "normal") {
    const next = active.next_mode;
    const at = active.next_transition;
    return next && at ? t.nextAt(labelOf(next), clockAt(at)) : undefined;
  }
  const parts = [labelOf(mode)];
  if (active.reason) parts.push(active.reason);
  if (active.until && active.until > 0) parts.push(t.until(clockAt(active.until)));
  return parts.join(" · ");
}

type Open = "time" | "mode" | undefined;

export function QuietSection() {
  const q = useModes();
  const list = q.data;
  const active = useActiveMode();
  const act = useModeActions();
  const undo = useUndoToast();
  const ask = useAskCindro();
  const ids = { now: useId(), long: useId(), times: useId() };
  const [error, setError] = useState<{ at: "now" | "times"; text: string } | undefined>(undefined);
  const [open, setOpen] = useState<Open>(undefined);
  const rulesRef = useRef<HTMLUListElement>(null);
  const timeRef = useRef<HTMLButtonElement>(null);
  const modeRef = useRef<HTMLButtonElement>(null);
  // Where focus goes once a change has landed (a removed time, a closed form); a new object each time.
  const [focusAt, setFocusAt] = useState<{ at: "rule"; id: string | undefined } | { at: "time" | "mode" } | undefined>(undefined);
  useEffect(() => {
    if (!focusAt) return;
    if (focusAt.at === "rule") {
      const next = focusAt.id === undefined ? null : rulesRef.current?.querySelector<HTMLElement>(`[data-rule="${CSS.escape(focusAt.id)}"] button`);
      (next ?? timeRef.current)?.focus();
    } else (focusAt.at === "time" ? timeRef : modeRef).current?.focus();
  }, [focusAt]);

  const modes: ModeChoice[] = (list?.modes ?? []).map((m) => ({ name: m.name, label: m.label ?? m.name }));
  if (!modes.some((m) => m.name === "normal")) modes.unshift({ name: "normal", label: t.normal });
  const labelOf = (name: string) => modes.find((m) => m.name === name)?.label ?? name;
  const now = active ? active.mode || "normal" : undefined;
  const mine = !!active && now !== "normal" && active.source === "manual";
  const line = statusLine(active, labelOf);

  const switchTo = (mode: string, minutes?: number) => {
    setError(undefined);
    act.switchTo(mode, minutes).then(
      (before) => {
        undo(t.modeNow(labelOf(mode)), () => act.restore(before));
      },
      (e: unknown) => {
        setError({ at: "now", text: youWords(e) });
      },
    );
  };
  const close = (which: "time" | "mode") => () => {
    setOpen(undefined);
    setFocusAt({ at: which });
  };

  return (
    <Section row="quiet" title={settings.rows.quiet.label} loading={!list} onRetry={() => void q.refetch()} lines={3}>
      <div className={s.field}>
        <span id={ids.now} className={s.label}>
          {t.rightNow}
        </span>
        <Segmented
          labelledBy={ids.now}
          variant="chips"
          commit="explicit"
          options={modes.map((m) => ({ id: m.name, label: m.label }))}
          value={now}
          onChange={(mode) => {
            switchTo(mode);
          }}
        />
        {line && <p className={s.status}>{line}</p>}
        {error?.at === "now" && <Refusal text={error.text} />}
      </div>
      {mine && now && (
        <div className={s.field}>
          <span id={ids.long} className={s.label}>
            {t.howLong}
          </span>
          <Segmented<Length>
            labelledBy={ids.long}
            commit="explicit"
            options={LENGTHS}
            value={active.until && active.until > 0 ? "hour" : "until"}
            onChange={(l) => {
              switchTo(now, l === "hour" ? 60 : undefined);
            }}
          />
        </div>
      )}
      <div className={s.field}>
        <span id={ids.times} className={s.label}>
          {t.times}
        </span>
        {list && list.rules.length === 0 && <p className={s.note}>{t.noTimes}</p>}
        <ul ref={rulesRef} className={s.rules} aria-labelledby={ids.times}>
          <AnimatePresence initial={false}>
            {(list?.rules ?? []).map((r, i, all) => {
              const parts = ruleParts(r, labelOf(r.mode), t, clockOf);
              const words = parts.join(" · ");
              // A schedule's "22:00–07:00" stays on one line.
              const timed = r.kind !== "signal" && r.kind !== "calendar" && (r.start_min ?? -1) >= 0;
              return (
                <m.li
                  key={r.id}
                  data-rule={r.id}
                  className={s.rule}
                  layout="position"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={motion.card}
                >
                  <span>
                    {parts.map((p, i) => (
                      <Fragment key={i}>
                        {i > 0 && " · "}
                        {timed && i === 2 ? <span className={s.nowrap}>{p}</span> : p}
                      </Fragment>
                    ))}
                  </span>
                  <button
                    type="button"
                    className={s.small}
                    aria-label={t.remove(words)}
                    onClick={() => {
                      setError(undefined);
                      act.removeRule(r.id).then(
                        () => {
                          // Focus goes to the next time (or the one before), else to Add a time.
                          setFocusAt({ at: "rule", id: (all[i + 1] ?? all[i - 1])?.id });
                          undo(t.ruleRemoved(words), () => act.addRule(ruleBack(r)));
                        },
                        (e: unknown) => {
                          setError({ at: "times", text: youWords(e) });
                        },
                      );
                    }}
                  >
                    {t.removeShort}
                  </button>
                </m.li>
              );
            })}
          </AnimatePresence>
        </ul>
        {error?.at === "times" && <Refusal text={error.text} />}
      </div>
      <div className={s.foot}>
        <Button
          ref={timeRef}
          variant="quiet"
          aria-expanded={open === "time"}
          onClick={() => {
            setOpen(open === "time" ? undefined : "time");
          }}
        >
          {t.addTime}
        </Button>
        <Button
          ref={modeRef}
          variant="quiet"
          aria-expanded={open === "mode"}
          onClick={() => {
            setOpen(open === "mode" ? undefined : "mode");
          }}
        >
          {t.newMode}
        </Button>
        <Button
          variant="quiet"
          onClick={() => {
            ask(settings.rows.quiet.label, t.sayItAsk);
          }}
        >
          {t.sayIt}
        </Button>
      </div>
      {open === "time" && <AddTime modes={modes} onDone={close("time")} />}
      {open === "mode" && <NewMode modes={modes} onDone={close("mode")} />}
    </Section>
  );
}
