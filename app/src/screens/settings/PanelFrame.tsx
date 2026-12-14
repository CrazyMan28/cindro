/**
 * A tile's panel, in place under the tiles (S12): its rows from the registry, host-only rows hidden
 * on a client or a phone with one note (X8), the computer toggle (X5), and Ask Cindro instead.
 */
import { useEffect, useId, useRef } from "react";
import { settings as copy, shell, you } from "../../copy/strings";
import type { Sheet } from "../../routes/search";
import { useServices } from "../../services/services";
import { useAskCindro, useCoreVersion, useSecurityToggle, type SecurityKey } from "../../services/settings";
import { AskCindro } from "../../ui/AskCindro";
import { HostOnlyNote } from "../../ui/HostOnlyNote";
import { Toggle3 } from "../../ui/Toggle3";
import { rowLabel, visibleRows, type SettingsRow } from "./registry";
import { YouPanel } from "./you/YouPanel";
import * as s from "./settings.css";

/** A security switch's words: the switch, and why it may wait for a second OK. */
const SECURITY: Record<"computer" | "lock", { key: SecurityKey; label: string; why?: string; refused: (why: string) => string }> = {
  computer: { key: "let_jarvis_use_computer", label: copy.computerToggle, refused: copy.refused },
  lock: { key: "auth_lock_enabled", label: you.lockToggle, why: you.lockWhy, refused: copy.unchanged },
};

/** A security switch in its row (X5): a change Core holds waits for your fingerprint. */
function SecurityRow({ row, kind, onPin }: { row: SettingsRow; kind: "computer" | "lock"; onPin: () => void }) {
  const words = SECURITY[kind];
  const t = useSecurityToggle(words.key);
  return (
    <li className={s.toggleRow} data-row={row.id} tabIndex={-1}>
      <span className={s.rowHeading}>{rowLabel(row)}</span>
      {t.value ? <Toggle3 label={words.label} value={t.value} onChange={t.set} /> : <span className={s.summaryWait} aria-hidden="true" />}
      {words.why && <p className={s.note}>{words.why}</p>}
      {t.note?.kind === "pin" && (
        <>
          <p className={s.note} role="status">{copy.needsPin}</p>
          <button type="button" className={s.row} onClick={onPin}>{copy.setPin}</button>
        </>
      )}
      {t.note?.kind === "refused" && <p className={s.refusal} role="status">{words.refused(t.note.why)}</p>}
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

  useEffect(() => {
    if (!focusRow) return;
    panelRef.current?.querySelector<HTMLElement>(`[data-row='${focusRow}']`)?.focus();
  }, [focusRow, tile]);

  return (
    <section ref={panelRef} className={s.panel} aria-labelledby={titleId}>
      <h3 id={titleId} className={s.panelTitle}>{title}</h3>
      {tile === "about" && version && <p className={s.note}>{copy.aboutCore(version)}</p>}
      {tile === "you" && <YouPanel />}
      {rows.length > 0 && (
        <ul className={s.rows}>
          {rows.map((r) =>
            r.toggle ? (
              <SecurityRow key={r.id} row={r} kind={r.toggle} onPin={() => { ask(copy.setPin); }} />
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
