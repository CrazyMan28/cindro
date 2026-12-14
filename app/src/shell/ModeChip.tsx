/**
 * The mode chip (S01, FEATURES A.modes): hidden in normal; otherwise the mode's icon, its name and
 * its countdown (a short form on medium widths and in the phone strip). Its popover says until
 * when and why, and offers End now for a mode you turned on, with a 6-second Undo; a mode a rule
 * or a signal turned on says so instead, since ending the override wouldn't change it.
 */
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { shell } from "../copy/strings";
import { useActiveMode, useEndMode } from "../services/status";
import { sharedClock } from "../store/clock";
import { ICON_STROKE, type IconName, icons } from "../ui/icons";
import { modeChipText, modeLabel } from "./modeChipText";
import * as s from "./shell.css";
import { StatusPopover } from "./StatusPopover";

const TIME = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const MINUTE = 60_000;

const ICON: Record<string, IconName> = { focus: "focus", work: "focus", quiet: "quiet", sleep: "quiet", dnd: "quiet", away: "away", travel: "away" };

export function ModeChip({ short = false }: { short?: boolean }) {
  const mode = useActiveMode();
  const endMode = useEndMode();
  const [open, setOpen] = useState(false);
  const chip = useRef<HTMLButtonElement>(null);
  const counting = typeof mode?.until === "number" && mode.until > 0;
  const subscribe = useCallback((changed: () => void) => (counting ? sharedClock().subscribe(changed) : () => undefined), [counting]);
  // Re-render only when the shown minute changes.
  const minute = useSyncExternalStore(subscribe, () => Math.floor(sharedClock().now() / MINUTE), () => 0);
  const text = modeChipText(mode, counting ? Math.max(sharedClock().now(), minute * MINUTE) : 0, TIME, short);
  const label = modeLabel(mode);
  if (!mode || text === null || label === null) return null;
  const Icon = icons[ICON[String(mode.mode)] ?? "mode"];
  const until = typeof mode.until === "number" && mode.until > 0 ? mode.until : 0;
  const reason = mode.reason?.trim() ?? "";
  const yours = mode.source === "manual";
  return (
    <>
      <button
        ref={chip}
        type="button"
        className={s.modeChip}
        aria-label={shell.modeChip(text)}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => { setOpen((o) => !o); }}
      >
        <Icon className={s.modeIcon} strokeWidth={ICON_STROKE} aria-hidden="true" />
        {text}
      </button>
      <StatusPopover open={open} anchor={chip} from={chip} label={label} onClose={() => { setOpen(false); }}>
        <p className={s.popoverTitle}>{until > 0 ? shell.modeUntilTitle(label, TIME.format(until)) : label}</p>
        {reason !== "" && <p className={s.popoverHint}>{reason}</p>}
        {yours ? (
          <button
            type="button"
            className={s.popoverAction}
            onClick={() => {
              endMode(mode);
              setOpen(false);
            }}
          >
            {shell.modeEndNow}
          </button>
        ) : (
          reason === "" && <p className={s.popoverHint}>{shell.modeAuto}</p>
        )}
      </StatusPopover>
    </>
  );
}
