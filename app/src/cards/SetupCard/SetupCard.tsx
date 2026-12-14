/**
 * One setup card (S11, SETUP-CHAT §3): the asking bot's small face (its glow pulses only on the
 * card that waits for you), a serif title, a one-line why, the kind's fields and what it changes,
 * one main action and Skip. Applied squishes into a green Done pill that says what changed;
 * dismissed into a quiet Skipped line. A kind Core can't apply opens its own place instead; a kind
 * this app doesn't know is the registry's notice. Pure: props in, handlers out.
 */
import { AnimatePresence, motion as m } from "motion/react";
import { useId, useState } from "react";
import { setup } from "../../copy/strings";
import { motion, reduced } from "../../design/motion";
import { tokens } from "../../design/tokens";
import { Face } from "../../face/Face";
import type { SetupCardState } from "../../protocol/contractA/methods/onboarding";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { ReceiptPill } from "../../ui/ReceiptPill";
import { NoticeCard } from "../NoticeCard";
import { changedFields, type FieldSpec, type KindSpec, setupSpec, setupTitle } from "./kinds";
import * as s from "./setup.css";

const t = setup.card;
const str = (v: unknown): string => (typeof v === "string" ? v : "");

export interface SetupCardProps {
  card: SetupCardState;
  botName: string;
  botColor?: string;
  botBody?: string;
  /** The one card that waits on you: only it glows (BRIEF: nothing else glows). */
  glow?: boolean;
  /** Core answered with an approval id: the change waits for the user's OK. */
  waiting?: boolean;
  busy?: boolean;
  error?: string;
  /** The card turned into a pill while on screen: say so once (a pill seen again is quiet). */
  announce?: boolean;
  onApply: (changes: Record<string, string>) => void;
  onSkip: () => void;
  onOpenPlace?: (place: string) => void;
}

export function SetupCard(p: SetupCardProps) {
  const still = useReducedMotion();
  const c = p.card as SetupCardState & Record<string, unknown>;
  const spec = setupSpec(c.kind);
  if (!spec) return <NoticeCard botName={p.botName} kind={c.kind} payload={c} detail="simple" />;
  const title = setupTitle(c);
  const state = c.status === "pending" ? "open" : c.status;
  return (
    <m.div className={s.slot} layout={!still} transition={reduced(motion.card, still)}>
      <AnimatePresence initial={false}>
        {state === "open" ? (
          <Open key="open" {...p} spec={spec} title={title} still={still} />
        ) : (
          <Collapsed key={state} done={state === "applied"} label={state === "applied" ? [t.doneAs(title), spec.applied?.(c) ?? ""].filter(Boolean).join(" · ") : t.skippedAs(title)} announce={p.announce === true} still={still} />
        )}
      </AnimatePresence>
    </m.div>
  );
}

function Collapsed({ done, label, announce, still }: { done: boolean; label: string; announce: boolean; still: boolean }) {
  const live = announce ? { role: "status", "aria-label": label } : {};
  return (
    <m.div
      {...live}
      className={`${s.pill} ${s.stage}`}
      initial={{ opacity: 0, scale: still ? 1 : tokens.motion.growFrom }}
      animate={{ opacity: 1, scale: 1 }}
      transition={reduced(motion.land, still)}
    >
      {done ? <ReceiptPill tone="done" parts={[label]} /> : <span className={s.skipped}><span aria-hidden="true">{setup.marks.skipped}</span> {label}</span>}
    </m.div>
  );
}

function Open(p: SetupCardProps & { spec: KindSpec; title: string; still: boolean }) {
  const c = p.card as SetupCardState & Record<string, unknown>;
  const { spec } = p;
  const fields = spec.fields ?? [];
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(fields.map((f) => [f.key, str(c[f.key])])));
  const why = str(c.reason) || spec.why || "";
  const place = spec.place;
  const details = spec.details?.(c) ?? [];
  const headId = useId();
  const main = () => {
    if (place) p.onOpenPlace?.(place);
    else p.onApply(changedFields(p.card, values));
  };
  const off = p.busy === true || p.waiting === true;
  return (
    <m.section
      className={`${s.card} ${s.stage}`}
      aria-labelledby={headId}
      aria-busy={p.busy === true}
      initial={{ opacity: 0, y: p.still ? 0 : tokens.space.s4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: p.still ? 1 : tokens.motion.approveSquish }}
      transition={reduced(motion.card, p.still)}
    >
      <header className={s.head}>
        <span className={s.faceWrap} data-waiting={p.glow === true && !p.waiting && !p.busy}>
          <Face name={p.botName} body={p.botBody ?? "blob"} color={p.botColor ?? tokens.botPalette[0]} state="idle" size={tokens.size.faceRow} />
        </span>
        <div className={s.titles}>
          <h3 id={headId} className={s.title}>{p.title}</h3>
          {why && <p className={s.why}>{why}</p>}
        </div>
      </header>
      {details.length > 0 && (
        <ul className={s.details} aria-label={t.changes}>
          {details.map((d) => <li key={d}>{d}</li>)}
        </ul>
      )}
      {fields.length > 0 && (
        <div className={s.fields}>
          {fields.map((f) => (
            <Field key={f.key} spec={f} value={values[f.key] ?? ""} disabled={off} onChange={(v) => { setValues((x) => ({ ...x, [f.key]: v })); }} />
          ))}
        </div>
      )}
      {p.error && <p role="alert" className={s.error}>{p.error}</p>}
      {p.waiting ? (
        <span className={s.waiting}>{t.waiting}</span>
      ) : (
        <div className={s.actions}>
          <button type="button" className={s.main} disabled={p.busy === true} onClick={main}>
            {place ? (t.open[place] ?? t.openPlace) : t.use}
          </button>
          <button type="button" className={s.quiet} disabled={p.busy === true} onClick={p.onSkip}>{setup.skip}</button>
        </div>
      )}
    </m.section>
  );
}

function Field({ spec, value, disabled, onChange }: { spec: FieldSpec; value: string; disabled: boolean; onChange: (v: string) => void }) {
  const id = useId();
  const label = t.fields[spec.key] ?? spec.key;
  if (spec.kind === "time") return <TimeField label={label} value={value} disabled={disabled} onChange={onChange} />;
  return (
    <div className={s.field}>
      <label className={s.label} htmlFor={id}>{label}</label>
      {spec.kind === "long" ? (
        <textarea id={id} className={s.textarea} rows={2} value={value} disabled={disabled} onChange={(e) => { onChange(e.target.value); }} />
      ) : (
        <input id={id} className={s.input} type="text" value={value} disabled={disabled} onChange={(e) => { onChange(e.target.value); }} />
      )}
    </div>
  );
}

/** A briefing's time: a few chips, and Other for a time of your own (no browser time picker). */
function TimeField({ label, value, disabled, onChange }: { label: string; value: string; disabled: boolean; onChange: (v: string) => void }) {
  const id = useId();
  const [other, setOther] = useState(() => value !== "" && !(t.times as readonly string[]).includes(value));
  const chips = [...t.times, t.otherTime];
  const current = other ? t.otherTime : value;
  return (
    <div className={s.field}>
      <span className={s.label} id={id}>{label}</span>
      <div role="radiogroup" aria-labelledby={id} className={s.timeChips}>
        {chips.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={c === current}
            className={s.timeChip}
            disabled={disabled}
            onClick={() => {
              const isOther = c === t.otherTime;
              setOther(isOther);
              if (!isOther) onChange(c);
            }}
          >
            {c}
          </button>
        ))}
      </div>
      {other && <input className={s.input} aria-label={t.otherTimeLabel} value={value} disabled={disabled} onChange={(e) => { onChange(e.target.value); }} />}
    </div>
  );
}
