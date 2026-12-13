import * as s from "./ui.css";

export type ReceiptTone = "done" | "stopped" | "failed" | "waiting";
const glyphs: Record<ReceiptTone, string> = { done: "✓", stopped: "■", failed: "×", waiting: "◌" };

/** The collapsed state of a resolved card: "Approved once · by your phone · 10:42". */
export function ReceiptPill({ tone, parts }: { tone: ReceiptTone; parts: string[] }) {
  return (
    <span className={`${s.pillBase} ${s.pill[tone]}`} data-tone={tone}>
      <span aria-hidden="true">{glyphs[tone]}</span>
      <span>{parts.join(" · ")}</span>
    </span>
  );
}
