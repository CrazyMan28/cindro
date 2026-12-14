/**
 * L02 the Code stage's terminal lines as a plain list (`role="log"`): for screen readers beside
 * xterm, and shown to everyone while xterm loads or if it can't (PLAN L02 build notes).
 */
import type { TermRow } from "../../services/code";
import * as s from "./stage.css";

export function TermList({ rows, label, shown }: { rows: readonly TermRow[]; label: string; shown: boolean }) {
  return (
    <ul role="log" aria-label={label} className={shown ? s.termList : s.termLines} data-shown={shown}>
      {rows.map((r) => <li key={r.key} data-tone={r.tone}>{r.text}</li>)}
    </ul>
  );
}
