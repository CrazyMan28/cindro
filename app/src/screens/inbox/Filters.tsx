/** A segment's filters (S09): one pressed at a time, All first. */
import { inbox as t } from "../../copy/strings";
import * as s from "./inbox.css";

export interface FilterOption {
  id: string;
  label: string;
}

export function Filters({ options, value, onChange }: { options: readonly FilterOption[]; value: string; onChange: (id: string) => void }) {
  return (
    <div role="group" aria-label={t.filter} className={s.filters}>
      {options.map((o) => (
        <button key={o.id} type="button" className={s.filter} aria-pressed={o.id === value} onClick={() => { onChange(o.id); }}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
