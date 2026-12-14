/** Search across every tile's rows (S12): matches are highlighted; a pick opens the row's tile. */
import { forwardRef } from "react";
import { settings as copy, shell } from "../../copy/strings";
import { useServices } from "../../services/services";
import { useAskCindro } from "../../services/settings";
import { AskCindro } from "../../ui/AskCindro";
import { rowLabel, searchRows, type SettingsRow } from "./registry";
import * as s from "./settings.css";

export const SettingsSearchBox = forwardRef<HTMLInputElement, { query: string; onQuery: (q: string) => void }>(function SettingsSearchBox({ query, onQuery }, ref) {
  return (
    <input
      ref={ref}
      type="search"
      className={s.search}
      aria-label={copy.search}
      placeholder={copy.search}
      value={query}
      onChange={(e) => { onQuery(e.target.value); }}
    />
  );
});

export function SettingsResults({ query, onPick }: { query: string; onPick: (row: SettingsRow) => void }) {
  const { link } = useServices();
  const ask = useAskCindro();
  const hits = searchRows(query, link?.role ?? "admin");
  if (hits.length === 0) {
    return (
      <div className={s.empty}>
        <p className={s.note}>{copy.noMatch(query.trim())}</p>
        <AskCindro panel={query.trim()} onAsk={() => { ask(query.trim()); }} />
      </div>
    );
  }
  return (
    <ul className={s.rows}>
      {hits.map(({ row, parts }) => (
        <li key={row.id}>
          <button type="button" className={s.row} aria-label={`${rowLabel(row)} · ${shell.sheetTiles[row.tile].title}`} onClick={() => { onPick(row); }}>
            <span>
              {parts.map((p, i) => (p.match ? <mark key={i} className={s.mark}>{p.text}</mark> : <span key={i}>{p.text}</span>))}
            </span>
            <span className={s.rowTile}>{shell.sheetTiles[row.tile].title}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
