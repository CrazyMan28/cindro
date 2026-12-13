import { useId, useState } from "react";
import { ui } from "../copy/strings";
import * as s from "./ui.css";

/** The one note at the end of a Settings section whose host-only rows are hidden here. */
export function HostOnlyNote() {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className={s.note}>
      <span>{ui.hostOnly}</span>
      <button
        type="button"
        className={s.link}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => { setOpen((o) => !o); }}
      >
        {ui.aboutThisDevice}
      </button>
      <p id={id} hidden={!open}>
        {ui.hostOnlyWhy}
      </p>
    </div>
  );
}
