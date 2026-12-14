/**
 * P08: You › What Cindro knows about you. The life profile by kind (Change replaces a line, Add
 * adds one), how long bots' own learning is kept (a shorter time deletes at once, so it says
 * exactly what goes), the words Cindro never keeps, and a copy of every memory as a file.
 */
import { useId, useState } from "react";
import { memoryWords as w } from "../../../copy/strings";
import { LIFE_KINDS } from "../../../protocol/contractA/methods/memory";
import type { MemoryRow } from "../../../protocol/contractA/methods/panel";
import { useLife, useMemoryExport, useMemorySettings, useSetLife } from "../../../services/memory";
import { Segmented } from "../../../ui/Segmented";
import { Section } from "./Section";
import * as s from "./you.css";

const RETENTION = ["0", "30", "90", "365"] as const;
type Retention = (typeof RETENTION)[number];
const retentionLabel = (r: Retention) => w.retention[Number(r)] ?? r;

function LifeLine({ row, kind }: { row: MemoryRow; kind: string }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(row.text);
  const set = useSetLife();
  const label = w.life[kind] ?? kind;
  return (
    <li className={s.item}>
      {editing ? (
        <form
          className={s.editForm}
          onSubmit={(e) => {
            e.preventDefault();
            if (!set.busy) void set.save(text, kind, { id: row.id, before: row.text }).then((ok) => { if (ok) setEditing(false); });
          }}
        >
          <textarea className={s.area} aria-label={label} rows={2} value={text} autoFocus onChange={(e) => { setText(e.target.value); }} />
          <div className={s.buttons}>
            <button type="button" className={s.small} onClick={() => { setEditing(false); setText(row.text); }}>{w.cancel}</button>
            <button type="submit" className={s.primary} aria-disabled={set.busy || !text.trim()}>{w.save}</button>
          </div>
        </form>
      ) : (
        <>
          <span>{row.text}</span>
          <button type="button" className={s.small} onClick={() => { setEditing(true); }}>{w.change}</button>
        </>
      )}
      {set.error && <p className={s.refusal} role="alert">{set.error}</p>}
    </li>
  );
}

function LifeGroup({ kind, rows }: { kind: string; rows: MemoryRow[] }) {
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const set = useSetLife();
  const label = w.life[kind] ?? kind;
  const headId = useId();
  return (
    <div className={s.field} role="group" aria-labelledby={headId}>
      <h5 id={headId} className={s.kindTitle}>{label}</h5>
      {rows.length === 0 ? <p className={s.note}>{w.lifeEmpty}</p> : (
        <ul className={s.rules} aria-labelledby={headId}>
          {rows.map((r) => <LifeLine key={r.id} row={r} kind={kind} />)}
        </ul>
      )}
      {adding ? (
        <form
          className={s.line}
          onSubmit={(e) => {
            e.preventDefault();
            if (!set.busy) void set.save(text, kind).then((ok) => { if (ok) { setAdding(false); setText(""); } });
          }}
        >
          <input className={`${s.input} ${s.grow}`} aria-label={label} value={text} autoFocus onChange={(e) => { setText(e.target.value); }} />
          <button type="button" className={s.small} onClick={() => { setAdding(false); }}>{w.cancel}</button>
          <button type="submit" className={s.primary} aria-disabled={set.busy || !text.trim()}>{w.addDo}</button>
        </form>
      ) : (
        <div className={s.line}>
          <button type="button" className={s.small} aria-label={w.addTo(label)} onClick={() => { setAdding(true); }}>{w.addOne}</button>
        </div>
      )}
      {set.error && <p className={s.refusal} role="alert">{set.error}</p>}
    </div>
  );
}

function Retention() {
  const { settings, busy, error, set } = useMemorySettings();
  const [asking, setAsking] = useState<Retention | undefined>(undefined);
  const now = settings ? (String(settings.retention_days) as Retention) : undefined;
  const shown = asking ?? (now && (RETENTION as readonly string[]).includes(now) ? now : undefined);
  const hintId = useId();
  return (
    <div className={s.field}>
      <span className={s.label}>{w.forgetAfter}</span>
      <Segmented
        label={w.forgetAfter}
        fill
        options={RETENTION.map((id) => ({ id, label: retentionLabel(id) }))}
        value={shown}
        onChange={(id) => {
          const days = Number(id);
          const current = settings?.retention_days ?? 0;
          // Keeping longer (or for ever) deletes nothing: it applies at once.
          if (days === 0 || (current !== 0 && days > current)) {
            setAsking(undefined);
            void set({ retention_days: days });
          } else if (days !== current) setAsking(id);
        }}
      />
      <p id={hintId} className={s.note}>{w.forgetAfterHint}</p>
      {asking && (
        <div className={s.confirm} role="group" aria-label={w.retentionDo(retentionLabel(asking))}>
          <p className={s.note}>{w.retentionConfirm(retentionLabel(asking))}</p>
          <div className={s.buttons}>
            <button type="button" className={s.small} onClick={() => { setAsking(undefined); }}>{w.cancel}</button>
            <button
              type="button"
              className={s.dangerSolid}
              aria-disabled={busy}
              onClick={() => {
                if (busy) return;
                void set({ retention_days: Number(asking) }).then((ok) => { if (ok) setAsking(undefined); });
              }}
            >
              {w.retentionDo(retentionLabel(asking))}
            </button>
          </div>
        </div>
      )}
      {error && <p className={s.refusal} role="alert">{error}</p>}
    </div>
  );
}

function NeverKeep() {
  const { settings, busy, error, set } = useMemorySettings();
  const [word, setWord] = useState("");
  const words = settings?.never_store ?? [];
  const fieldId = useId();
  const listId = useId();
  return (
    <div className={s.field}>
      <h5 id={listId} className={s.kindTitle}>{w.neverKeep}</h5>
      {settings && (words.length === 0 ? <p className={s.note}>{w.neverKeepEmpty}</p> : (
        <ul className={s.rules} aria-labelledby={listId}>
          {words.map((x) => (
            <li key={x} className={s.item}>
              <span>{x}</span>
              <button type="button" className={s.small} aria-label={w.removeWord(x)} onClick={() => { if (!busy) void set({ never_store: words.filter((y) => y !== x) }, { never_store: words }); }}>{w.removeDo}</button>
            </li>
          ))}
        </ul>
      ))}
      <form
        className={s.line}
        onSubmit={(e) => {
          e.preventDefault();
          const x = word.trim();
          if (busy || !x || !settings) return;
          void set({ never_store: words.includes(x) ? words : [...words, x] }, { never_store: words }).then((ok) => { if (ok) setWord(""); });
        }}
      >
        <label className={s.note} htmlFor={fieldId}>{w.neverKeepField}</label>
        <input id={fieldId} className={`${s.input} ${s.grow}`} value={word} onChange={(e) => { setWord(e.target.value); }} />
        <button type="submit" className={s.small} aria-disabled={busy || !word.trim()}>{w.addWord}</button>
      </form>
      {error && <p className={s.refusal} role="alert">{error}</p>}
    </div>
  );
}

function SaveCopy() {
  const { state, save } = useMemoryExport();
  return (
    <div className={s.actions}>
      <button type="button" className={s.small} aria-disabled={state === "saving"} onClick={() => { if (state !== "saving") void save(); }}>
        {state === "saving" ? w.exporting : w.exportAll}
      </button>
      {state === "saved" && <span className={s.ok} role="status">{w.exported}</span>}
      {state === "error" && <p className={s.refusal} role="alert">{w.exportFailed}</p>}
    </div>
  );
}

export function MemoriesSection() {
  const { groups, loaded } = useLife();
  return (
    <Section row="memories" title={w.knows}>
      {loaded && LIFE_KINDS.map((k) => <LifeGroup key={k} kind={k} rows={groups[k] ?? []} />)}
      <Retention />
      <NeverKeep />
      <SaveCopy />
    </Section>
  );
}
