import * as s from "./ui.css";

/** done ✓, denied × (quiet, not alarming), withdrawn – (cancelled, withdrawn, ran out), stopped ■, failed ×, waiting ◌. */
export type ReceiptTone = "done" | "denied" | "withdrawn" | "stopped" | "failed" | "waiting";
const glyphs: Record<ReceiptTone, string> = { done: "✓", denied: "×", withdrawn: "–", stopped: "■", failed: "×", waiting: "◌" };

/** The collapsed state of a resolved card: "Approved once · by your phone · 10:42". One line; the whole text is its title. */
export function ReceiptPill({ tone, parts }: { tone: ReceiptTone; parts: string[] }) {
  const text = parts.join(" · ");
  return (
    <span className={`${s.pillBase} ${s.pill[tone]}`} data-tone={tone} title={text}>
      <span aria-hidden="true">{glyphs[tone]}</span>
      <span className={s.pillText}>{text}</span>
    </span>
  );
}
