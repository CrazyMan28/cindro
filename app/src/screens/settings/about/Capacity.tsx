/**
 * How much at once (P07): how many things each service works on at the same time, and how many
 * places are kept free for chat. Save sends only what changed, merged into Core's numbers; Core
 * may hold the change for your OK.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { about as copy } from "../../../copy/strings";
import { qk } from "../../../query/keys";
import { serviceLabel, useCapacity, useCapacityChange } from "../../../services/about";
import * as c from "../connected/connected.css";
import { Fold, Said } from "../safety/parts";

const RESERVE = "reserve";

export function CapacitySection({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const client = useQueryClient();
  const cap = useCapacity();
  const line = cap.data ? copy.capacity.line(cap.data.reserved_interactive) : undefined;
  return (
    <Fold row="capacity" title={copy.capacity.title} line={line} open={open} onToggle={onToggle} onRetry={() => { void client.invalidateQueries({ queryKey: qk.capacity() }); }}>
      <CapacityForm />
    </Fold>
  );
}

function CapacityForm() {
  const cap = useCapacity().data;
  const change = useCapacityChange();
  const [draft, setDraft] = useState<Readonly<Record<string, string>>>({});
  if (!cap) return null;
  const services = Object.keys(cap.provider_caps);
  const shown = (id: string, value: number) => draft[id] ?? String(value);
  const set = (id: string) => (v: string) => { setDraft((d) => ({ ...d, [id]: v })); };

  const save = () => {
    if (change.busy) return;
    const caps: Record<string, number> = {};
    for (const id of services) {
      const v = Number(draft[id]);
      if (draft[id] !== undefined && Number.isInteger(v) && v >= 0 && v !== cap.provider_caps[id]) caps[id] = v;
    }
    const reserve = Number(draft[RESERVE]);
    const reserveChanged = draft[RESERVE] !== undefined && Number.isInteger(reserve) && reserve >= 0 && reserve !== cap.reserved_interactive;
    setDraft({});
    if (Object.keys(caps).length === 0 && !reserveChanged) return;
    void change.run({ ...(Object.keys(caps).length > 0 ? { provider_caps: caps } : {}), ...(reserveChanged ? { reserved_interactive: reserve } : {}), merge: true });
  };

  return (
    <>
      <p className={c.hint}>{copy.capacity.hint}</p>
      {services.map((id) => (
        <Count key={id} label={copy.capacity.atOnce(serviceLabel(id))} value={shown(id, cap.provider_caps[id] ?? 0)} onChange={set(id)} />
      ))}
      <Count label={copy.capacity.reserve} value={shown(RESERVE, cap.reserved_interactive)} onChange={set(RESERVE)} />
      <div className={c.buttons}>
        <button type="button" className={c.primary} aria-disabled={change.busy || undefined} onClick={save}>
          {copy.capacity.save}
        </button>
      </div>
      <Said outcome={change.outcome} onAgain={change.again} />
    </>
  );
}

function Count({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className={c.label}>
      {label}
      <input type="number" min={0} step={1} className={c.input} value={value} onChange={(e) => { onChange(e.target.value); }} />
    </label>
  );
}
