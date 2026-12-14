import { useId, useState } from "react";
import { pages } from "../../copy/strings";
import * as s from "./chat.css";

/**
 * The model actually running. When Core ran another than the one asked for, a small amber dot
 * marks it and a tap says so; Core sends no reason for the switch yet (a Core gap, PLAN S04).
 */
export function ModelChip({ model, instead }: { model: string | undefined; instead: string | undefined }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!model) return null;
  if (instead === undefined) {
    return (
      <span role="group" aria-label={pages.chat.model} className={s.model} title={model}>
        <span className={s.modelName}>{model}</span>
      </span>
    );
  }
  return (
    <span role="group" aria-label={pages.chat.model} className={s.modelWrap}>
      <button
        type="button"
        className={s.model}
        data-tap="true"
        title={pages.chat.instead(model, instead)}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => { setOpen((o) => !o); }}
      >
        <span className={s.modelDot} aria-hidden="true" />
        <span className={s.modelName}>{model}</span>
      </button>
      {open && <span id={id} role="status" className={s.modelWhy}>{pages.chat.insteadWhy(model, instead)}</span>}
    </span>
  );
}
