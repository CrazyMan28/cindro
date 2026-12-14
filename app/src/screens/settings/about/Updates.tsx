/**
 * Updates (P07): Core's version, Check now (Core can take up to 30 s), Update now on Core's own
 * computer only (a client is told where, with help), and Core's two update switches. Core sends
 * no update events: a dropped link while updating reads as Core restarting, and once it's back
 * Core is checked again. About keeps the update's state, so a closed fold doesn't lose it.
 */
import { useQueryClient } from "@tanstack/react-query";
import { about as copy } from "../../../copy/strings";
import { qk } from "../../../query/keys";
import { type UpdateView, type Updates, useAutoUpdateChange } from "../../../services/about";
import { useServices } from "../../../services/services";
import { useAskCindro, useCoreSettings, useCoreVersion } from "../../../services/settings";
import * as c from "../connected/connected.css";
import { Fold, Said } from "../safety/parts";
import * as v from "../vault/vault.css";

function viewWords(st: UpdateView): { words: string; tone: "good" | "bad" | "busy" | "plain" } | undefined {
  switch (st.kind) {
    case "checking": return { words: copy.updates.checking, tone: "busy" };
    case "ready": return { words: st.version ? copy.updates.readyVersion(st.version) : copy.updates.ready, tone: "plain" };
    case "upToDate": return { words: copy.updates.upToDate, tone: "good" };
    case "applying": return { words: copy.updates.applying, tone: "busy" };
    case "applied": return { words: copy.updates.applied, tone: "good" };
    case "notApplied": return { words: copy.updates.notApplied, tone: "bad" };
    case "restarting": return { words: copy.updates.restarting, tone: "busy" };
    case "updated": return { words: copy.updates.updatedTo(st.version), tone: "good" };
    case "cant": return { words: copy.updates.cantHere, tone: "bad" };
    case "error": return { words: copy.updates.cantCheck, tone: "bad" };
    default: return undefined;
  }
}

const TONE = { good: c.good, bad: c.error, busy: c.waiting, plain: c.line } as const;

export function UpdatesSection({ updates, open, onToggle }: { updates: Updates; open: boolean; onToggle: () => void }) {
  const client = useQueryClient();
  const settings = useCoreSettings();
  // Core's status, or its settings when status is quiet (useCoreVersion reads both).
  const { version } = useCoreVersion();
  const line = version ? copy.updates.version(version) : settings.isError ? copy.updates.title : undefined;
  return (
    <Fold row="updates" title={copy.updates.title} line={line} open={open} onToggle={onToggle} onRetry={() => { void client.invalidateQueries({ queryKey: qk.coreSettings() }); }}>
      <UpdatesBody updates={updates} />
    </Fold>
  );
}

function UpdatesBody({ updates }: { updates: Updates }) {
  const { link } = useServices();
  const ask = useAskCindro();
  const host = link?.role !== "client";
  const { view, check, update, outcome, again, held } = updates;
  const said = viewWords(view);
  // Check now always works, except while a check runs or the update is being sent.
  const checking = view.kind === "checking" || outcome.kind === "saving";
  const ready = view.kind === "ready" || view.kind === "notApplied";
  // How the held ask went, or why Core refused the update.
  const settled = view.kind !== "restarting" && view.kind !== "updated" && view.kind !== "applying";
  const showOutcome = settled && ((held && outcome.kind !== "saved") || outcome.kind === "failed");
  return (
    <div className={v.scope}>
      <div className={c.buttons}>
        <button type="button" className={c.small} aria-disabled={checking || undefined} onClick={() => { if (!checking) void check(); }}>
          {copy.updates.check}
        </button>
        {host && ready && (
          <button type="button" className={c.primary} onClick={() => { void update(); }}>
            {copy.updates.apply}
          </button>
        )}
      </div>
      {said && (
        <p className={TONE[said.tone]} role="status">
          {said.words}
        </p>
      )}
      {showOutcome && outcome.kind !== "idle" && <Said outcome={outcome} onAgain={again} canAgain={false} />}
      {view.kind === "cant" && (
        <div className={c.buttons}>
          <button type="button" className={c.small} onClick={() => { ask(copy.updates.cantHereAsk); }}>
            {copy.askCindro}
          </button>
        </div>
      )}
      {!host && ready && (
        <div className={c.buttons}>
          <p className={c.hint}>{copy.updates.fromHost}</p>
          <button type="button" className={c.small} onClick={() => { ask(copy.updates.fromHostAsk); }}>
            {copy.askCindro}
          </button>
        </div>
      )}
      <AutoSwitches />
    </div>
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
        <label key={it.key} className={v.row}>
          <span className={c.line}>{it.label}</span>
          <button
            type="button"
            role="switch"
            aria-checked={it.on}
            aria-label={it.label}
            aria-disabled={change.busy || undefined}
            data-state={change.busy ? "pending" : it.on ? "on" : "off"}
            className={v.toggle}
            onClick={() => { if (!change.busy) void change.run({ patch: { [it.key]: !it.on } }); }}
          />
        </label>
      ))}
      <Said outcome={change.outcome} onAgain={change.again} />
    </>
  );
}
