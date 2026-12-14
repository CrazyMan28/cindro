import * as s from "./ui.css";

/** A ghost chip above the composer, matched locally from the intent table. Tab or tap opens it. */
export function IntentChip({ label, onOpen }: { label: string; onOpen: () => void }) {
  return (
    <button
      type="button"
      className={s.chip}
      aria-label={label}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "Tab" && !e.shiftKey) {
          e.preventDefault();
          onOpen();
        }
      }}
    >
      <span aria-hidden="true">↵</span>
      <span aria-hidden="true">{label.replace(/^↵\s*/, "")}</span>
    </button>
  );
}
