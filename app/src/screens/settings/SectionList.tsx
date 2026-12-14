/**
 * The Cindro sheet's four tiles (S12): each carries Core's live summary; arrows move between them.
 * Safety's says what needs a look when anything does, in terra (P06 review fix, BRIEF §2 rule 3).
 */
import type { KeyboardEvent } from "react";
import { shell } from "../../copy/strings";
import { SHEETS, type Sheet } from "../../routes/search";
import { useSafetyAlert } from "../../services/safety";
import { useTileSummaries } from "../../services/settings";
import * as s from "./settings.css";

export function SectionList({ active, onPick }: { active: Sheet; onPick: (t: Sheet) => void }) {
  const summaries = useTileSummaries();
  const alert = useSafetyAlert();
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    e.preventDefault();
    buttons[(at + step + buttons.length) % buttons.length]?.focus();
  };
  return (
    <div className={s.tiles} onKeyDown={onKeyDown}>
      {SHEETS.map((k) => {
        const alerting = k === "safety" && alert !== undefined;
        const summary = alerting ? alert : summaries[k];
        return (
          <button
            key={k}
            type="button"
            className={s.tile}
            aria-current={k === active ? "true" : undefined}
            data-alert={alerting || undefined}
            onClick={() => { onPick(k); }}
          >
            <span className={s.tileTitle}>{shell.sheetTiles[k].title}</span>
            {summary ? <span className={alerting ? s.tileAlert : s.tileSummary}>{summary}</span> : <span className={s.summaryWait} aria-hidden="true" />}
          </button>
        );
      })}
    </div>
  );
}
