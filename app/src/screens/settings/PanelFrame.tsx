/**
 * A tile's panel, in place under the tiles (S12): its rows from the registry on one surface, each
 * with its glyph, what it is or Core's state, and where pressing it goes (BRIEF §5); host-only rows
 * hidden on a client or a phone with one note (X8); the computer toggle (X5); Ask Cindro instead.
 * Offline it says so first, with a retry. A picked search hit's row takes focus once.
 */
import { ChevronRight, MessageCircle } from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import { motion as m } from "motion/react";
import { type KeyboardEvent, type Ref, useEffect, useId, useRef } from "react";
import { errors, settings as copy, shell } from "../../copy/strings";
import { motion, reduced } from "../../design/motion";
import { tokens } from "../../design/tokens";
import type { Sheet } from "../../routes/search";
import { useReadiness, useRetry, useServices } from "../../services/services";
import { useAskCindro, useCoreVersion, useOpenObjectives, useOpenPlace } from "../../services/settings";
import { useReducedMotion } from "../../shell/useReducedMotion";
import { AskCindro } from "../../ui/AskCindro";
import { Button } from "../../ui/Button";
import { ErrorState } from "../../ui/ErrorState";
import { HostOnlyNote } from "../../ui/HostOnlyNote";
import { ComputerRow } from "./ComputerRow";
import { rowLabel, type SettingsRow, visibleRows } from "./registry";
import { ROW_ICONS } from "./rowIcons";
import * as s from "./settings.css";

const FOCUSABLE = "button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex='-1'])";

/** The row element's own control: the row's button, or the first control inside it (the switch). */
function control(el: Element | null): HTMLElement | null {
  if (!(el instanceof HTMLElement)) return null;
  return el.matches(FOCUSABLE) ? el : el.querySelector<HTMLElement>(FOCUSABLE);
}

interface RowProps {
  row: SettingsRow;
  open: boolean;
  describedBy: string;
  /** Shown as a small tile (Connected) rather than a line in a list. */
  asTile: boolean;
  onPress: () => void;
}

function Row({ row, open, describedBy, asTile, onPress }: RowProps) {
  const Icon = ROW_ICONS[row.id];
  const Go = row.place ? ChevronRight : MessageCircle;
  const line = copy.rows[row.id].line;
  return (
    <li className={asTile ? s.rowTileItem : s.rowItem}>
      <button type="button" className={asTile ? s.tileRow : s.row} data-row={row.id} data-tone={open ? "needs" : undefined} aria-describedby={describedBy} onClick={onPress}>
        <Icon className={s.rowIcon} size={tokens.size.glyph} aria-hidden="true" />
        <span className={s.rowText}>
          <span>{rowLabel(row)}</span>
          {line && <span className={s.rowLine}>{line}</span>}
        </span>
        {open && <span className={s.setUp}>{copy.setUp}</span>}
        <Go className={s.rowGo} size={tokens.size.glyph} aria-hidden="true" />
      </button>
    </li>
  );
}

function About() {
  const { version, failed, retry } = useCoreVersion();
  if (version) return <p className={s.about}>{copy.aboutCore(version)}</p>;
  if (!failed) return null;
  return (
    <div className={s.empty}>
      <p className={s.note}>{copy.couldNotRead}</p>
      <Button variant="secondary" onClick={retry}>{copy.tryAgain}</Button>
    </div>
  );
}

/** Arrow keys move through the rows (BRIEF §4); a switch keeps its own keys. */
function onRowKeys(e: KeyboardEvent<HTMLUListElement>) {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (!step) return;
  const items = [...e.currentTarget.children].map(control).filter((c): c is HTMLElement => c !== null);
  const at = items.findIndex((c) => c === document.activeElement);
  if (at < 0) return;
  e.preventDefault();
  items[(at + step + items.length) % items.length]?.focus();
}

interface PanelFrameProps {
  tile: Sheet;
  /** The row to focus once, if a search hit for this tile asked for one. */
  takeFocus?: (tile: Sheet) => string | undefined;
  ref?: Ref<HTMLElement>;
}

export function PanelFrame({ tile, takeFocus, ref }: PanelFrameProps) {
  const { link } = useServices();
  const ask = useAskCindro();
  const openPlace = useOpenPlace();
  const openSteps = useOpenObjectives();
  const readiness = useReadiness();
  const retry = useRetry();
  const navigate = useNavigate();
  const rm = useReducedMotion();
  const askId = useId();
  const placeId = useId();
  const listRef = useRef<HTMLUListElement>(null);
  const { rows, hidden } = visibleRows(tile, link?.role ?? "client");
  const title = shell.sheetTiles[tile].title;
  const asTiles = tile === "connected";

  useEffect(() => {
    const row = takeFocus?.(tile);
    if (!row) return;
    control(listRef.current?.querySelector(`[data-row='${row}']`) ?? null)?.focus();
  }, [takeFocus, tile]);

  return (
    <m.section
      ref={ref}
      className={s.panel}
      aria-label={title}
      initial={{ opacity: 0, y: rm ? 0 : tokens.space.s3 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      transition={reduced(motion.card, rm)}
    >
      {readiness === "none" && (
        <ErrorState what={errors.offline.what} why={errors.offline.why} action={{ label: shell.connect, onClick: () => { void navigate({ to: "/connect" }); } }} />
      )}
      {readiness === "offline" && <ErrorState what={errors.offline.what} why={errors.offline.why} action={{ label: errors.offline.fix, onClick: retry }} />}
      {tile === "about" && <About />}
      {rows.length > 0 && (
        <ul ref={listRef} className={asTiles ? s.rowTiles : s.rows} onKeyDown={onRowKeys}>
          {rows.map((r) =>
            r.toggle === "computer" ? (
              <ComputerRow key={r.id} />
            ) : (
              <Row
                key={r.id}
                row={r}
                open={r.objective !== undefined && openSteps?.has(r.objective) === true}
                describedBy={r.place ? placeId : askId}
                asTile={asTiles}
                onPress={() => {
                  if (r.place) openPlace(r.place);
                  else ask(copy.rows[r.id].ask);
                }}
              />
            ),
          )}
        </ul>
      )}
      <span id={askId} hidden>{copy.asksCindro}</span>
      <span id={placeId} hidden>{copy.opensTeam}</span>
      {hidden > 0 && <HostOnlyNote />}
      <div className={s.foot}>
        <AskCindro panel={title} onAsk={() => { ask(copy.tileAsk[tile]); }} />
      </div>
    </m.section>
  );
}
