/**
 * Restore points (P06): copies Core keeps of a file before a bot changes it. Put back says what it
 * will do first (what's there now is replaced: Core shows no preview), then `snapshot.restore`.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { connected as common, safety as copy } from "../../../copy/strings";
import type { RestorePoint } from "../../../protocol/contractA/methods/safety";
import { qk } from "../../../query/keys";
import { type Change, size, useChange, useRestorePoints, when } from "../../../services/safety";
import * as c from "../connected/connected.css";
import { Fold, Said } from "./parts";
import * as s from "./safety.css";

const parts = (path: string): string[] => path.split(/[\\/]/).filter(Boolean);
const fileName = (path: string): string => parts(path).pop() ?? path;
/** The file and its folder ("notes/plan.md"): the full path is in its title. */
const shortPath = (path: string): string => parts(path).slice(-2).join("/") || path;

export function RestoreSection({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const data = useRestorePoints();
  const client = useQueryClient();
  const restore = useChange("snapshot.restore", [qk.restorePoints()]);
  let line: string | undefined;
  if (data) line = data.snapshots.length > 0 ? copy.restore.count(data.snapshots.length) : copy.restore.none;
  return (
    <Fold
      row="restorePoints"
      title={copy.titles.restore}
      line={line}
      open={open}
      onToggle={onToggle}
      onRetry={() => { void client.invalidateQueries({ queryKey: qk.restorePoints() }); }}
    >
      {data && data.snapshots.length > 0 && (
        <ul className={c.list} aria-label={copy.titles.restore}>
          {data.snapshots.map((p) => (
            <Point key={p.id} point={p} restore={restore} />
          ))}
        </ul>
      )}
      <Said outcome={restore.outcome} onAgain={restore.again} savedWords={copy.restore.done} />
    </Fold>
  );
}

function Point({ point, restore }: { point: RestorePoint; restore: Change<"snapshot.restore"> }) {
  const [sure, setSure] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const name = fileName(point.path);
  return (
    <li className={c.item}>
      <div className={c.itemHead}>
        <div className={c.itemText}>
          <h5 className={c.itemName}>{name}</h5>
          <span className={`${c.itemSub} ${s.mono}`} title={point.path}>
            {shortPath(point.path)}
          </span>
          <span className={c.itemSub}>{[size(point.size), when(point.at)].filter(Boolean).join(" · ")}</span>
        </div>
        <button ref={trigger} type="button" className={c.small} aria-expanded={sure} aria-label={copy.restore.putBackThing(name)} onClick={() => { setSure((x) => !x); }}>
          {copy.restore.putBack}
        </button>
      </div>
      {sure && (
        <>
          <p className={c.line}>{copy.restore.effect(name, when(point.at))}</p>
          <div className={c.buttons}>
            <button
              type="button"
              className={c.danger}
              aria-disabled={restore.busy || undefined}
              onClick={() => {
                if (restore.busy) return;
                setSure(false);
                trigger.current?.focus();
                void restore.run({ id: point.id });
              }}
            >
              {copy.restore.putItBack}
            </button>
            <button
              type="button"
              className={c.quiet}
              onClick={() => {
                setSure(false);
                trigger.current?.focus();
              }}
            >
              {common.cancel}
            </button>
          </div>
        </>
      )}
    </li>
  );
}
