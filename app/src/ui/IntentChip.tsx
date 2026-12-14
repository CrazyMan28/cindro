import { ui } from "../copy/strings";
import * as s from "./ui.css";

/**
 * A ghost chip above the composer, matched locally from the intent table. Tab (with the caret at
 * the end of the field) or a tap opens it; the chip shows that key, not ↵, which sends.
 */
export function IntentChip({ label, onOpen }: { label: string; onOpen: () => void }) {
  return (
    <button
      type="button"
      className={s.chip}
      aria-label={label}
      aria-keyshortcuts="Tab"
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "Tab" && !e.shiftKey) {
          e.preventDefault();
          onOpen();
        }
      }}
    >
      <svg className={s.chipIcon} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 3.5 13.9 9a2 2 0 0 0 1.2 1.2l5.4 1.8-5.4 1.8a2 2 0 0 0-1.2 1.2L12 20.5 10.1 15a2 2 0 0 0-1.2-1.2L3.5 12l5.4-1.8A2 2 0 0 0 10.1 9z" />
      </svg>
      <span aria-hidden="true">{label}</span>
      <kbd className={s.chipKey} aria-hidden="true">{ui.intentKey}</kbd>
    </button>
  );
}
