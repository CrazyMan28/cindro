/**
 * Updates (P07): Core's version, Check now (Core can take up to 30 s), Update now on Core's own
 * computer only (a client is told where to do it), and Core's two update switches. Core sends no
 * update events: a dropped link while updating reads as Core restarting.
 */
import { useQueryClient } from "@tanstack/react-query";
import { about as copy } from "../../../copy/strings";
import { qk } from "../../../query/keys";
import { useAutoUpdateChange, useUpdates, type UpdateState } from "../../../services/about";
import { useServices } from "../../../services/services";
import { useCoreSettings, useCoreVersion } from "../../../services/settings";
import * as c from "../connected/connected.css";
import { Fold, Said } from "../safety/parts";

function stateWords(st: UpdateState): string | undefined {
  switch (st.kind) {
    case "checking": return copy.updates.checking;
    case "ready": return copy.updates.ready;
    case "upToDate": return copy.updates.upToDate;
    case "applying": return copy.updates.applying;
    case "applied": return copy.updates.applied;
    case "restarting": return copy.updates.restarting;
    case "cant":
    case "error": return st.words;
    default: return undefined;
  }
}

export function UpdatesSection({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const client = useQueryClient();
  const settings = useCoreSettings();
  const version = useCoreVersion() ?? (typeof settings.data?.version === "string" ? settings.data.version : undefined);
  const line = version ? copy.updates.version(version) : settings.isError ? copy.updates.title : undefined;
  return (
    <Fold row="updates" title={copy.updates.title} line={line} open={open} onToggle={onToggle} onRetry={() => { void client.invalidateQueries({ queryKey: qk.coreSettings() }); }}>
      <UpdatesBody />
    </Fold>
  );
}

function UpdatesBody() {
  const { link } = useServices();
  const host = link?.role !== "client";
  const { state, check, update, outcome, again } = useUpdates();
  const words = stateWords(state);
  const busy = state.kind === "checking" || state.kind === "applying" || state.kind === "restarting";
  const bad = state.kind === "cant" || state.kind === "error";
  return (
    <>
      <div className={c.buttons}>
        <button type="button" className={c.small} aria-disabled={busy || undefined} onClick={() => { if (!busy) void check(); }}>
          {copy.updates.check}
        </button>
        {host && state.kind === "ready" && (
          <button type="button" className={c.primary} onClick={() => { void update(); }}>
            {copy.updates.apply}
          </button>
        )}
      </div>
      {words && (
        <p className={bad ? c.error : state.kind === "applied" || state.kind === "upToDate" ? c.good : c.line} role="status">
          {words}
        </p>
      )}
      {outcome.kind === "waiting" && <Said outcome={outcome} onAgain={again} />}
      {!host && state.kind === "ready" && <p className={c.hint}>{copy.updates.fromHost}</p>}
      <AutoSwitches />
    </>
  );
}

function AutoSwitches() {
  const s = useCoreSettings().data;
  const change = useAutoUpdateChange();
  if (!s) return null;
  const items = [
    { key: "auto_update", label: copy.updates.autoCheck, on: s.auto_update === true },
    { key: "auto_update_apply", label: copy.updates.autoInstall, on: s.auto_update_apply === true },
  ] as const;
  return (
    <>
      {items.map((it) => (
        <div key={it.key} className={c.itemHead}>
          <span className={c.line}>{it.label}</span>
          <button
            type="button"
            role="switch"
            aria-checked={it.on}
            aria-label={it.label}
            aria-disabled={change.busy || undefined}
            className={c.switchTrack}
            onClick={() => { if (!change.busy) void change.run({ patch: { [it.key]: !it.on } }); }}
          >
            <span className={c.switchKnob} />
          </button>
        </div>
      ))}
      <Said outcome={change.outcome} onAgain={change.again} />
    </>
  );
}
