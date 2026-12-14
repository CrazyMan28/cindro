/**
 * One setup card (S11, SETUP-CHAT §3): the asking bot's small face (its glow pulses while the card
 * waits for you), a serif title, a one-line why, the kind's fields, one main action and Later.
 * Applied squishes into a green Done pill; dismissed into a quiet Skipped line. A kind Core can't
 * apply opens its own place instead. Pure: props in, handlers out.
 */
import { motion as m } from "motion/react";
import { useId, useState } from "react";
import { setup } from "../../copy/strings";
import { growFrom, motion, reduced } from "../../design/motion";
import { tokens } from "../../design/tokens";
import { Face } from "../../face/Face";
import type { SetupCardState } from "../../protocol/contractA/methods/onboarding";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { ReceiptPill } from "../../ui/ReceiptPill";
import { changedFields, type FieldSpec, setupSpec, setupTitle } from "./kinds";
import * as s from "./setup.css";

const t = setup.card;
const str = (v: unknown): string => (typeof v === "string" ? v : "");

export interface SetupCardProps {
  card: SetupCardState;
  botName: string;
  botColor?: string;
  botBody?: string;
  /** Core answered with an approval id: the change waits for the user's OK. */
  waiting?: boolean;
  busy?: boolean;
  error?: string;
  onApply: (changes: Record<string, string>) => void;
  onLater: () => void;
  onOpenPlace?: (place: string) => void;
}

export function SetupCard(p: SetupCardProps) {
  const c = p.card as SetupCardState & Record<string, unknown>;
  const title = setupTitle(c);
  if (c.status === "applied") return <Collapsed tone="done" label={t.doneAs(title)} />;
  if (c.status === "dismissed") return <Collapsed tone="stopped" label={t.skippedAs(title)} />;
  return <Open {...p} title={title} />;
}

function Collapsed({ tone, label }: { tone: "done" | "stopped"; label: string }) {
  const still = useReducedMotion();
  return (
    <m.div role="status" aria-label={label} className={s.pill} initial={still ? { opacity: 0 } : growFrom} animate={{ scale: 1, opacity: 1 }} transition={reduced(motion.land, still)}>
      <ReceiptPill tone={tone} parts={[label]} />
    </m.div>
  );
}

function Open(p: SetupCardProps & { title: string }) {
  const c = p.card as SetupCardState & Record<string, unknown>;
  const spec = setupSpec(c.kind);
  const fields = spec?.fields ?? [];
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(fields.map((f) => [f.key, str(c[f.key])])));
  const why = str(c.reason) || spec?.why || "";
  const place = spec?.place;
  const headId = useId();
  const still = useReducedMotion();
  const main = () => {
    if (place) p.onOpenPlace?.(place);
    else p.onApply(changedFields(p.card, values));
  };
  return (
    <m.section
      className={s.card}
      aria-labelledby={headId}
      aria-busy={p.busy === true}
      initial={{ opacity: 0, y: still ? 0 : tokens.space.s4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reduced(motion.land, still)}
    >
      <header className={s.head}>
        <span className={s.faceWrap} data-waiting={!p.waiting && !p.busy}>
          <Face name={p.botName} body={p.botBody ?? "blob"} color={p.botColor ?? tokens.botPalette[0]} state="idle" size={tokens.size.faceRow} />
        </span>
        <div className={s.titles}>
          <h3 id={headId} className={s.title}>{p.title}</h3>
          {why && <p className={s.why}>{why}</p>}
        </div>
      </header>
      {fields.length > 0 && (
        <div className={s.fields}>
          {fields.map((f) => (
            <Field key={f.key} spec={f} value={values[f.key] ?? ""} disabled={p.busy === true || p.waiting === true} onChange={(v) => { setValues((x) => ({ ...x, [f.key]: v })); }} />
          ))}
        </div>
      )}
      {p.error && <p role="alert" className={s.error}>{p.error}</p>}
      {p.waiting ? (
        <span className={s.waiting}>{t.waiting}</span>
      ) : (
        <div className={s.actions}>
          <button type="button" className={s.main} disabled={p.busy === true} onClick={main}>
            {place ? t.open(place) : t.use}
          </button>
          <button type="button" className={s.quiet} disabled={p.busy === true} onClick={p.onLater}>{setup.later}</button>
        </div>
      )}
    </m.section>
  );
}

function Field({ spec, value, disabled, onChange }: { spec: FieldSpec; value: string; disabled: boolean; onChange: (v: string) => void }) {
  const id = useId();
  const label = t.fields[spec.key] ?? spec.key;
  return (
    <div className={s.field}>
      <label className={s.label} htmlFor={id}>{label}</label>
      {spec.kind === "long" ? (
        <textarea id={id} className={s.input} rows={2} value={value} disabled={disabled} onChange={(e) => { onChange(e.target.value); }} />
      ) : (
        <input id={id} className={s.input} type={spec.kind === "time" ? "time" : "text"} value={value} disabled={disabled} onChange={(e) => { onChange(e.target.value); }} />
      )}
    </div>
  );
}
