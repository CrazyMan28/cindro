/**
 * A tile's panel, in place under the tiles (S12): its rows from the registry, host-only rows hidden
 * on a client or a phone with one note (X8), the computer toggle (X5), and Ask Cindro instead.
 */
import { useEffect, useId, useRef } from "react";
import { settings as copy, shell } from "../../copy/strings";
import type { Sheet } from "../../routes/search";
import { useServices } from "../../services/services";
import { useAskCindro, useCoreVersion } from "../../services/settings";
import { AskCindro } from "../../ui/AskCindro";
import { HostOnlyNote } from "../../ui/HostOnlyNote";
import { ComputerRow } from "./ComputerRow";
import { rowLabel, visibleRows } from "./registry";
import * as s from "./settings.css";

export function PanelFrame({ tile, focusRow }: { tile: Sheet; focusRow?: string | undefined }) {
  const { link } = useServices();
  const ask = useAskCindro();
  const version = useCoreVersion();
  const titleId = useId();
  const listRef = useRef<HTMLUListElement>(null);
  const { rows, hidden } = visibleRows(tile, link?.role ?? "admin");
  const title = shell.sheetTiles[tile].title;

  useEffect(() => {
    if (!focusRow) return;
    listRef.current?.querySelector<HTMLElement>(`[data-row='${focusRow}']`)?.focus();
  }, [focusRow, tile]);

  return (
    <section className={s.panel} aria-labelledby={titleId}>
      <h3 id={titleId} className={s.panelTitle}>{title}</h3>
      {tile === "about" && version && <p className={s.note}>{copy.aboutCore(version)}</p>}
      {rows.length > 0 && (
        <ul ref={listRef} className={s.rows}>
          {rows.map((r) =>
            r.toggle === "computer" ? (
              <ComputerRow key={r.id} />
            ) : (
              <li key={r.id}>
                <button type="button" className={s.row} data-row={r.id} onClick={() => { ask(rowLabel(r)); }}>
                  {rowLabel(r)}
                </button>
              </li>
            ),
          )}
        </ul>
      )}
      {hidden > 0 && <HostOnlyNote />}
      <div className={s.foot}>
        <AskCindro panel={title} onAsk={() => { ask(title); }} />
      </div>
    </section>
  );
}
