/**
 * Activity record (P06): what bots did, newest first (`audit.list`, the latest 50: Core has no
 * paging), with Core's things to look at (`incidents.list`). Check the record verifies its chain;
 * Save a copy downloads it (Core sends it inline, up to 4 MiB). Both sit on top so what they say
 * shows where you pressed. Rows are dense and in plain words: who did what, never tool ids or
 * Core's own names; 8 show first.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { safety as copy } from "../../../copy/strings";
import { qk } from "../../../query/keys";
import { useDeviceList } from "../../../services/devices";
import { useBotNames } from "../../../services/folders";
import { actorName, capital, doingWords, useIncidents, useRecord, useRecordCheck, useRecordExport, when } from "../../../services/safety";
import { useAskCindro } from "../../../services/settings";
import { Skeleton } from "../../../ui/Skeleton";
import * as c from "../connected/connected.css";
import { Fold } from "./parts";
import * as s from "./safety.css";

/** Rows shown before Show more. */
const FIRST = 8;

function useActor() {
  const bots = useBotNames();
  const devices = useDeviceList() ?? [];
  return (actor: string) => actorName(actor, bots, devices);
}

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
      <Tools />
      {incidents && incidents.incidents.length > 0 && <Look incidents={incidents.incidents} />}
      <Latest />
    </Fold>
  );
}

function Look({ incidents }: { incidents: readonly { kind: string; at: number; actor: string }[] }) {
  const ask = useAskCindro();
  const who = useActor();
  return (
    <>
      <p className={c.subhead}>{copy.record.lookTitle}</p>
      <ul className={c.list} aria-label={copy.record.lookTitle}>
        {incidents.map((x, i) => {
          const words = copy.record.kinds[x.kind] ?? copy.record.unusual;
          const at = when(x.at);
          return (
            <li key={`${String(x.at)}:${String(i)}`} className={c.item}>
              <div className={c.itemHead}>
                <div className={c.itemText}>
                  <span className={c.line}>{words}</span>
                  <span className={c.itemSub}>{[x.actor ? who(x.actor) : "", at].filter(Boolean).join(" · ")}</span>
                </div>
                <button type="button" className={c.small} aria-label={copy.record.askAbout(words)} onClick={() => { ask(at ? `${words} (${at})` : words); }}>
                  {copy.check.fix.advanced}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function Latest() {
  const record = useRecord();
  const who = useActor();
  const [all, setAll] = useState(false);
  if (record.failed && !record.data) {
    return (
      <div className={c.buttons}>
        <p className={c.error} role="status">
          {copy.record.cantRead}
        </p>
        <button type="button" className={c.small} onClick={record.retry}>
          {copy.record.tryAgain}
        </button>
      </div>
    );
  }
  const entries = record.data?.entries ?? [];
  const shown = all ? entries : entries.slice(0, FIRST);
  return (
    <Skeleton loading={!record.data} onRetry={record.retry} lines={3}>
      {entries.length > 0 && (
        <>
          <p className={c.subhead}>{copy.record.latest}</p>
          <ul className={s.entries} aria-label={copy.record.latest}>
            {shown.map((e) => (
              <li key={String(e.id)} className={s.entry}>
                <span className={s.entryWhat}>
                  {capital(doingWords(e.tool))}
                  {!e.ok && <span className={s.refused}>{copy.record.refused}</span>}
                </span>
                <span className={s.entryWhen}>{[who(e.actor), when(e.ts)].filter(Boolean).join(" · ")}</span>
              </li>
            ))}
          </ul>
          {entries.length > shown.length && (
            <div className={c.buttons}>
              <button type="button" className={c.quiet} onClick={() => { setAll(true); }}>
                {copy.record.more(entries.length - shown.length)}
              </button>
            </div>
          )}
        </>
      )}
    </Skeleton>
  );
}

function Tools() {
  const check = useRecordCheck();
  const save = useRecordExport();
  const ask = useAskCindro();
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
      {sv?.kind === "saved" && (
        <p className={sv.bad ? c.error : c.good} role="status">
          {sv.bad ? copy.record.savedBad(sv.bad) : copy.record.saved}
        </p>
      )}
      {sv?.kind === "tooBig" && (
        <div className={c.buttons}>
          <p className={c.error} role="status">
            {copy.record.tooBig}
          </p>
          <button type="button" className={c.small} onClick={() => { ask(copy.record.askForItWords); }}>
            {copy.record.askForIt}
          </button>
        </div>
      )}
      {sv?.kind === "error" && <p className={c.error} role="status">{sv.why}</p>}
    </>
  );
}
