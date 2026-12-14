/**
 * Off switches (P06): stop one bot or one device now, until you turn it back on. Turn off says
 * what it will do first; Core applies both ways at once (`killswitch.set` / `clear`) and says how
 * many chats it stopped.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { connected as common, safety as copy } from "../../../copy/strings";
import { qk } from "../../../query/keys";
import { useDeviceList } from "../../../services/devices";
import { useBotNames } from "../../../services/folders";
import { useChange, useSwitches } from "../../../services/safety";
import * as c from "../connected/connected.css";
import { Fold, Said } from "./parts";

type Scope = "agent" | "device";
interface Target {
  scope: Scope;
  id: string;
  name: string;
}

const REREAD = [qk.switches(), qk.safety()] as const;

export function SwitchesSection({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const sw = useSwitches();
  const bots = useBotNames();
  const devices = useDeviceList() ?? [];
  const client = useQueryClient();
  const off = useChange("killswitch.set", REREAD);
  const on = useChange("killswitch.clear", REREAD);
  const isOff = new Set((sw?.switches ?? []).map((x) => `${x.scope}:${x.id}`));
  let line: string | undefined;
  if (sw) line = sw.switches.length > 0 ? copy.switches.count(sw.switches.length) : copy.switches.allOn;
  const targets: Target[] = [
    ...bots.map((b) => ({ scope: "agent" as const, id: b.id, name: b.name })),
    ...devices.map((d) => ({ scope: "device" as const, id: d.id, name: d.name })),
  ];
  const stopped = off.result?.reconciliation?.busy_sessions ?? 0;
  return (
    <Fold
      row="offSwitches"
      title={copy.titles.switches}
      line={line}
      open={open}
      onToggle={onToggle}
      onRetry={() => { void client.invalidateQueries({ queryKey: qk.switches() }); }}
    >
      <ul className={c.list} aria-label={copy.titles.switches}>
        {targets.map((t) => (
          <Item
            key={`${t.scope}:${t.id}`}
            target={t}
            off={isOff.has(`${t.scope}:${t.id}`)}
            busy={off.busy || on.busy}
            onOff={() => { void off.run({ scope: t.scope, id: t.id }); }}
            onOn={() => { void on.run({ scope: t.scope, id: t.id }); }}
          />
        ))}
      </ul>
      <Said outcome={off.outcome} onAgain={off.again} savedWords={stopped > 0 ? copy.switches.stopped(stopped) : copy.switches.turnedOff} />
      <Said outcome={on.outcome} onAgain={on.again} />
    </Fold>
  );
}

function Item({ target, off, busy, onOff, onOn }: { target: Target; off: boolean; busy: boolean; onOff: () => void; onOn: () => void }) {
  const [sure, setSure] = useState(false);
  return (
    <li className={c.item}>
      <div className={c.itemHead}>
        <div className={c.itemText}>
          <h5 className={c.itemName}>{target.name}</h5>
          <span className={c.itemSub}>
            {target.scope === "agent" ? copy.switches.bot : copy.switches.device}
            {off ? ` · ${copy.switches.off}` : ""}
          </span>
        </div>
        {off ? (
          <button type="button" className={c.small} aria-disabled={busy || undefined} onClick={() => { if (!busy) onOn(); }}>
            {copy.switches.backOn}
          </button>
        ) : (
          <button type="button" className={c.small} aria-expanded={sure} onClick={() => { setSure((x) => !x); }}>
            {copy.switches.turnOff}
          </button>
        )}
      </div>
      {sure && !off && (
        <>
          <p className={c.line}>{copy.switches.effect(target.name)}</p>
          <div className={c.buttons}>
            <button
              type="button"
              className={c.danger}
              aria-disabled={busy || undefined}
              onClick={() => {
                if (busy) return;
                setSure(false);
                onOff();
              }}
            >
              {copy.switches.turnOffThing(target.name)}
            </button>
            <button type="button" className={c.quiet} onClick={() => { setSure(false); }}>
              {common.cancel}
            </button>
          </div>
        </>
      )}
    </li>
  );
}
