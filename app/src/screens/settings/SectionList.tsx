/**
 * The Cindro sheet's four tiles (S12): each carries Core's live summary. Arrows move between them
 * as the 2×2 grid they are (Left and Right by one, Up and Down by a row), Home and End to the ends.
 * Safety's says what needs a look when anything does, in terra (P06 review fix, BRIEF §2 rule 3).
 */
import type { KeyboardEvent } from "react";
import { shell } from "../../copy/strings";
import { SHEETS, type Sheet } from "../../routes/search";
import { useSafetyAlert } from "../../services/safety";
import { type Summary, useTileSummaries } from "../../services/settings";
import * as s from "./settings.css";

const COLUMNS = 2;

function onGridKeys(e: KeyboardEvent<HTMLDivElement>) {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
  const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
  if (at < 0) return;
  const n = buttons.length;
  const to = { ArrowRight: at + 1, ArrowLeft: at - 1, ArrowDown: at + COLUMNS, ArrowUp: at - COLUMNS, Home: 0, End: n - 1 }[e.key];
  if (to === undefined) return;
  e.preventDefault();
  buttons[(to + n) % n]?.focus();
}

export function SectionList({ active, onPick }: { active: Sheet; onPick: (t: Sheet) => void }) {
  const summaries = useTileSummaries();
  const alert = useSafetyAlert();
  return (
    <div className={s.tiles} onKeyDown={onGridKeys}>
      {SHEETS.map((k) => {
        // A change waiting for your OK says so first; otherwise what needs a look (P06).
        const alerting = k === "safety" && alert !== undefined && summaries.safety?.tone !== "wait";
        const summary: Summary | undefined = alerting ? { text: alert, tone: "needs" } : summaries[k];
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
            {summary ? (
              <span className={s.tileSummary} data-tone={summary.tone}>{summary.text}</span>
            ) : (
              <span className={s.summaryWaitIn} aria-hidden="true"><span className={s.summaryWait} /></span>
            )}
          </button>
        );
      })}
    </div>
  );
}
