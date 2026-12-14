/**
 * How much at once (P07, under Advanced): how many things each service works on at the same time
 * (1 to 8; a service Core has no number for has no limit) and how many places are kept free for
 * chat (0 to 4). Steppers, never a typed 0: Core reads 0 as "no limit". Save shows once something
 * changed and sends only that, merged into Core's numbers; Core may hold it for your OK, and the
 * numbers you chose stay until it's done.
 */
import { useQueryClient } from "@tanstack/react-query";
import { Minus, Plus } from "lucide-react";
import { type KeyboardEvent, useState } from "react";
import { about as copy } from "../../../copy/strings";
import { qk } from "../../../query/keys";
import { serviceLabel, useCapacity, useCapacityChange } from "../../../services/about";
import * as c from "../connected/connected.css";
import { Said } from "../safety/parts";
import { InnerFold } from "../vault/InnerFold";
import * as v from "../vault/vault.css";

const RESERVE = "reserve";
/** The services Core caps by default (ProviderAdmission), shown even when Core has no number. */
const KNOWN = ["codex", "chatgpt", "claude", "server_claude"];
const CAP = { min: 1, max: 8 } as const;
const KEEP = { min: 0, max: 4 } as const;

export function CapacityFold({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const client = useQueryClient();
  const cap = useCapacity();
  return (
    <InnerFold
      row="capacity"
      title={copy.capacity.title}
      line={cap.data ? copy.capacity.line(cap.data.reserved_interactive) : undefined}
      failed={cap.isError ? copy.cantRead(copy.capacity.title.toLowerCase()) : undefined}
      onRetry={() => { void client.invalidateQueries({ queryKey: qk.capacity() }); }}
      open={open}
      onToggle={onToggle}
    >
      <CapacityForm />
    </InnerFold>
  );
}

type Draft = Readonly<Record<string, number | undefined>>;

function CapacityForm() {
  const cap = useCapacity().data;
  const change = useCapacityChange();
  const [kept, setDraft] = useState<Draft>({});
  // A change still waiting for your OK shows the numbers it asked for, even once the fold has
  // closed and opened again (the wait lives in the app's store); once Core has it, its own show.
  const asked: Draft = change.busy ? { ...change.pending?.provider_caps, ...(change.pending?.reserved_interactive !== undefined ? { [RESERVE]: change.pending.reserved_interactive } : {}) } : {};
  const draft: Draft = change.outcome.kind === "saved" ? {} : { ...asked, ...kept };
  if (!cap) return null;
  const services = [...KNOWN, ...Object.keys(cap.provider_caps).filter((k) => !KNOWN.includes(k))];
  const valueOf = (id: string): number | undefined => (id in draft ? draft[id] : id === RESERVE ? cap.reserved_interactive : cap.provider_caps[id]);
  const set = (id: string) => (n: number) => {
    if (change.busy) return;
    if (change.outcome.kind !== "idle") change.clear();
    setDraft({ ...draft, [id]: n });
  };

  const caps: Record<string, number> = {};
  for (const id of services) {
    const n = draft[id];
    if (n !== undefined && n >= CAP.min && n !== cap.provider_caps[id]) caps[id] = n;
  }
  const reserve = draft[RESERVE];
  const reserveChanged = reserve !== undefined && reserve !== cap.reserved_interactive;
  const changed = Object.keys(caps).length > 0 || reserveChanged;

  const save = () => {
    if (change.busy || !changed) return;
    void change.run({ ...(Object.keys(caps).length > 0 ? { provider_caps: caps } : {}), ...(reserveChanged ? { reserved_interactive: reserve } : {}), merge: true });
  };

  return (
    <>
      <p className={c.hint}>{copy.capacity.hint}</p>
      <ul className={c.list}>
        {services.map((id) => {
          const name = serviceLabel(id);
          return (
            <Stepper
              key={id}
              name={name}
              label={copy.capacity.atOnce(name)}
              value={valueOf(id)}
              {...CAP}
              changed={id in draft && draft[id] !== cap.provider_caps[id]}
              busy={change.busy}
              onChange={set(id)}
            />
          );
        })}
        <Stepper
          name={copy.capacity.reserve}
          label={copy.capacity.reserve}
          value={valueOf(RESERVE)}
          {...KEEP}
          changed={reserveChanged}
          busy={change.busy}
          onChange={set(RESERVE)}
        />
      </ul>
      {changed && (
        <div className={c.buttons}>
          <button type="button" className={c.primary} aria-disabled={change.busy || undefined} onClick={save}>
            {copy.capacity.save}
          </button>
        </div>
      )}
      <Said outcome={change.outcome} onAgain={change.again} />
    </>
  );
}

/**
 * One number as a spinbutton (arrows, Home, End), with − and + for the pointer. `undefined` is
 * no limit: above the top, so − brings it to the top and + does nothing.
 */
function Stepper({ name, label, value, min, max, changed, busy, onChange }: {
  name: string;
  label: string;
  value: number | undefined;
  min: number;
  max: number;
  changed: boolean;
  busy: boolean;
  onChange: (n: number) => void;
}) {
  const go = (n: number) => {
    const next = Math.min(max, Math.max(min, n));
    if (next !== value) onChange(next);
  };
  const atTop = value === undefined || value >= max;
  const atBottom = value !== undefined && value <= min;
  const fewer = () => { if (!busy) go(value === undefined ? max : value - 1); };
  const more = () => { if (!busy && value !== undefined) go(value + 1); };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const to: Record<string, (() => void) | undefined> = {
      ArrowUp: more,
      ArrowRight: more,
      ArrowDown: fewer,
      ArrowLeft: fewer,
      Home: () => { if (!busy) go(min); },
      End: () => { if (!busy) go(max); },
    };
    const f = to[e.key];
    if (!f) return;
    e.preventDefault();
    f();
  };
  return (
    <li className={v.stepRow}>
      <span className={c.line}>{name}</span>
      <span className={v.stepper}>
        <button type="button" className={v.stepButton} tabIndex={-1} aria-label={copy.capacity.fewer(label)} aria-disabled={atBottom || busy || undefined} onClick={fewer}>
          <Minus className={v.glyph} aria-hidden="true" />
        </button>
        <div
          role="spinbutton"
          tabIndex={0}
          className={v.stepValue}
          aria-label={label}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={value}
          aria-valuetext={value === undefined ? copy.capacity.noLimit : undefined}
          data-changed={changed}
          onKeyDown={onKey}
        >
          {value === undefined ? copy.capacity.noLimit : value}
        </div>
        <button type="button" className={v.stepButton} tabIndex={-1} aria-label={copy.capacity.more(label)} aria-disabled={atTop || busy || undefined} onClick={more}>
          <Plus className={v.glyph} aria-hidden="true" />
        </button>
      </span>
    </li>
  );
}
