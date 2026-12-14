/**
 * Activity record (P06): what bots did, newest first (`audit.list`, the latest 50: Core has no
 * paging), with Core's things to look at (`incidents.list`). Check the record verifies its chain;
 * Save a copy downloads it (Core sends it inline, up to 4 MiB).
 */
import { useQueryClient } from "@tanstack/react-query";
import { safety as copy } from "../../../copy/strings";
import { qk } from "../../../query/keys";
import { useBotNames } from "../../../services/folders";
import { useIncidents, useRecord, useRecordCheck, useRecordExport, when } from "../../../services/safety";
import * as c from "../connected/connected.css";
import { Fold } from "./parts";
import * as s from "./safety.css";

export function RecordSection({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const incidents = useIncidents();
  const client = useQueryClient();
  let line: string | undefined;
  if (incidents) line = incidents.incidents.length > 0 ? copy.record.look(incidents.incidents.length) : copy.record.nothing;
  return (
    <Fold
      row="record"
      title={copy.titles.record}
      line={line}
      open={open}
      onToggle={onToggle}
      onRetry={() => { void client.invalidateQueries({ queryKey: qk.incidents() }); }}
    >
      {incidents && incidents.incidents.length > 0 && (
        <>
          <p className={c.subhead}>{copy.record.lookTitle}</p>
          <ul className={c.list} aria-label={copy.record.lookTitle}>
            {incidents.incidents.map((x, i) => (
              <li key={`${String(x.at)}:${String(i)}`} className={c.item}>
                <span className={c.line}>{x.summary}</span>
                <span className={c.itemSub}>{when(x.at)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <Latest />
      <Tools />
    </Fold>
  );
}

function Latest() {
  const record = useRecord(true);
  const bots = useBotNames();
  const nameOf = (id: string) => bots.find((b) => b.id === id)?.name ?? id;
  if (!record || record.entries.length === 0) return null;
  return (
    <>
      <p className={c.subhead}>{copy.record.latest}</p>
      <ul className={c.list} aria-label={copy.record.latest}>
        {record.entries.map((e) => (
          <li key={String(e.id)} className={c.item}>
            <span className={c.line}>{e.summary || e.tool}</span>
            <span className={c.itemSub}>{[nameOf(e.actor), e.tool, when(e.ts), e.ok ? "" : copy.record.refused].filter(Boolean).join(" · ")}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

function Tools() {
  const check = useRecordCheck();
  const save = useRecordExport();
  const st = check.state;
  const sv = save.state;
  return (
    <>
      <div className={c.buttons}>
        <button type="button" className={c.small} aria-disabled={st?.kind === "checking" || undefined} onClick={() => { if (st?.kind !== "checking") void check.check(); }}>
          {copy.record.check}
        </button>
        <button type="button" className={c.small} aria-disabled={sv?.kind === "saving" || undefined} onClick={() => { if (sv?.kind !== "saving") void save.save(); }}>
          {copy.record.save}
        </button>
      </div>
      {st?.kind === "checking" && <p className={s.progress} role="status">{copy.record.checking}</p>}
      {st?.kind === "good" && <p className={c.good} role="status">{copy.record.good(st.rows)}</p>}
      {st?.kind === "bad" && <p className={c.error} role="status">{copy.record.bad(st.id, st.reason)}</p>}
      {st?.kind === "error" && <p className={c.error} role="status">{st.why}</p>}
      {sv?.kind === "saving" && <p className={s.progress} role="status">{copy.record.saving}</p>}
      {sv?.kind === "error" && <p className={c.error} role="status">{sv.why}</p>}
    </>
  );
}
