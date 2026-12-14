/**
 * A tile's panel, in place under the tiles (S12): its rows from the registry, host-only rows hidden
 * on a client or a phone with one note (X8), the computer toggle (X5), Safety's sections (P06), and
 * Ask Cindro instead.
 */
import { useEffect, useId, useRef } from "react";
import { settings as copy, shell } from "../../copy/strings";
import type { Sheet } from "../../routes/search";
import { usePlaces } from "../../services/folders";
import { useServices } from "../../services/services";
import { useAskCindro, useComputerToggle, useCoreVersion } from "../../services/settings";
import { AskCindro } from "../../ui/AskCindro";
import { HostOnlyNote } from "../../ui/HostOnlyNote";
import { Toggle3 } from "../../ui/Toggle3";
import { rowLabel, SETTINGS_ROWS, visibleRows, type SettingsRow } from "./registry";
import { ConnectedPanel } from "./connected/ConnectedPanel";
import { SafetyPanel } from "./safety/SafetyPanel";
import { YouPanel } from "./you/YouPanel";
import * as s from "./settings.css";

function ComputerRow({ row }: { row: SettingsRow }) {
  const t = useComputerToggle();
  const { link } = useServices();
  const core = usePlaces().core;
  // On a phone or another computer, the toggle is for the computer Core runs on (review fix).
  const host = (link?.role ?? "admin") === "admin";
  return (
    <li className={s.toggleRow}>
      <span className={s.rowHeading}>{rowLabel(row)}</span>
      {t.value ? <Toggle3 label={host ? copy.computerToggle : copy.computerToggleOn(core)} value={t.value} onChange={t.set} /> : <span className={s.summaryWait} aria-hidden="true" />}
      {!host && <p className={s.note}>{copy.computerToggleHint}</p>}
      {t.note?.kind === "pin" && <p className={s.note} role="status">{copy.needsPin}</p>}
      {t.note?.kind === "refused" && <p className={s.refusal} role="status">{copy.refused(t.note.why)}</p>}
      {t.note?.kind === "error" && <p className={s.refusal} role="status">{t.note.why}</p>}
    </li>
  );
}

export function PanelFrame({ tile, focusRow }: { tile: Sheet; focusRow?: string | undefined }) {
  const { link } = useServices();
  const ask = useAskCindro();
  const version = useCoreVersion();
  const titleId = useId();
  const panelRef = useRef<HTMLElement>(null);
  const visible = visibleRows(tile, link?.role ?? "admin");
  const { hidden } = visible;
  const rows = visible.rows.filter((r) => !r.section);
  const title = shell.sheetTiles[tile].title;
  // Safety keeps Use of this PC on top; its other rows (Account access) wait under its More (P06).
  const lead = tile === "safety" ? rows.filter((r) => r.toggle === "computer") : rows;
  const later = tile === "safety" ? rows.filter((r) => r.toggle !== "computer") : [];
  const list = (rs: SettingsRow[]) => rs.length > 0 && (
    <ul className={s.rows}>
      {rs.map((r) =>
        r.toggle === "computer" ? (
          <ComputerRow key={r.id} row={r} />
        ) : (
          <li key={r.id}>
            <button type="button" className={s.row} data-row={r.id} onClick={() => { ask(rowLabel(r)); }}>
              {rowLabel(r)}
            </button>
          </li>
        ),
      )}
    </ul>
  );

  useEffect(() => {
    if (!focusRow) return;
    const target = SETTINGS_ROWS.find((r) => r.id === focusRow)?.in ?? focusRow;
    panelRef.current?.querySelector<HTMLElement>(`[data-row='${target}']`)?.focus();
  }, [focusRow, tile]);

  return (
    <section ref={panelRef} className={s.panel} aria-labelledby={titleId}>
      <h3 id={titleId} className={s.panelTitle}>{title}</h3>
      {tile === "about" && version && <p className={s.note}>{copy.aboutCore(version)}</p>}
      {tile === "you" && <YouPanel />}
      {tile === "connected" && <ConnectedPanel />}
      {list(lead)}
      {/* Safety leads with Use of this PC, then its sections (P06). */}
      {tile === "safety" && <SafetyPanel key={focusRow ?? ""} focusRow={focusRow} more={list(later)} />}
      {hidden > 0 && <HostOnlyNote />}
      <div className={s.foot}>
        <AskCindro panel={title} onAsk={() => { ask(title); }} />
      </div>
    </section>
  );
}
