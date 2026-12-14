/**
 * The mode chip (S01, FEATURES A.modes): hidden in normal; otherwise the mode with its countdown.
 * Its popover offers End now (`mode.clear_override`). Esc or a second click closes it.
 */
import { useCallback, useId, useState, useSyncExternalStore } from "react";
import { shell } from "../copy/strings";
import { useActiveMode, useEndMode } from "../services/status";
import { sharedClock } from "../store/clock";
import { modeChipText } from "./modeChip";
import * as s from "./shell.css";

const TIME = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const MINUTE = 60_000;

export function ModeChip() {
  const mode = useActiveMode();
  const endMode = useEndMode();
  const [open, setOpen] = useState(false);
  const id = useId();
  const counting = typeof mode?.until === "number" && mode.until > 0;
  const subscribe = useCallback((changed: () => void) => (counting ? sharedClock().subscribe(changed) : () => undefined), [counting]);
  // Re-render only when the shown minute changes.
  const minute = useSyncExternalStore(subscribe, () => Math.floor(sharedClock().now() / MINUTE), () => 0);
  const text = modeChipText(mode, counting ? Math.max(sharedClock().now(), minute * MINUTE) : 0, TIME);
  if (text === null) return null;
  return (
    <div className={s.modeWrap}>
      <button
        type="button"
        className={s.modeChip}
        aria-label={shell.modeChip(text)}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => { setOpen((o) => !o); }}
      >
        {text}
      </button>
      {open && (
        <div id={id} className={s.modePopover} onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}>
          <button
            type="button"
            className={s.pillAction}
            onClick={() => {
              endMode();
              setOpen(false);
            }}
          >
            {shell.modeEndNow}
          </button>
        </div>
      )}
    </div>
  );
}
