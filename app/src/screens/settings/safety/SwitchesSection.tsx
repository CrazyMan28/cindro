/**
 * Off switches (P06): stop one bot or one device now, until you turn it back on. Turn off says
 * what it will do first (and what it costs, for Cindro or the phone you OK changes with); Core
 * applies both ways at once (`killswitch.set` / `clear`) and says how many chats it stopped.
 * STOP shows here when it is on, and every switch that is off gets a row, even one for a tool, a
 * website, or a bot or device that is gone, so it can always be turned back on.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { connected as common, safety as copy } from "../../../copy/strings";
import { SWITCH_SCOPES } from "../../../protocol/contractA/methods/safety";
import { qk } from "../../../query/keys";
import { useDeviceList } from "../../../services/devices";
import { useBotNames } from "../../../services/folders";
import { tokens } from "../../../design/tokens";
import { Face } from "../../../face/Face";
import { type BotLook, capital, doingWords, useApprovers, useBotLooks, useChange, useSwitches } from "../../../services/safety";
import * as c from "../connected/connected.css";
import { Fold, Said } from "./parts";
import * as s from "./safety.css";

type Scope = (typeof SWITCH_SCOPES)[number];
interface Target {
  scope: Scope;
  id: string;
  name: string;
  kind: string;
  /** What turning it off costs, said before. */
  warn?: string;
  /** A bot's face (it sleeps while the bot is off). */
  look?: BotLook;
}

const REREAD = [qk.switches(), qk.safety()] as const;
const isScope = (x: string): x is Scope => (SWITCH_SCOPES as readonly string[]).includes(x);

/** A switch no current bot or device row shows: named by what it is. */
function orphan(scope: Scope, id: string): Target {
  if (scope === "tool") return { scope, id, name: capital(doingWords(id)), kind: copy.switches.tool };
  if (scope === "domain") return { scope, id, name: id, kind: copy.switches.website };
  if (scope === "agent") return { scope, id, name: copy.switches.removedBot, kind: copy.switches.bot };
  return { scope, id, name: copy.switches.removedDevice, kind: copy.switches.device };
}

export function SwitchesSection({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const sw = useSwitches();
  const bots = useBotNames();
  const devices = useDeviceList() ?? [];
  const approvers = useApprovers();
  const looks = useBotLooks();
  const client = useQueryClient();
  const off = useChange("killswitch.set", REREAD);
  const on = useChange("killswitch.clear", REREAD);
  const isOff = new Set((sw?.switches ?? []).map((x) => `${x.scope}:${x.id}`));
  let line: string | undefined;
  if (sw) {
    if (sw.global) line = copy.switches.stop;
    else line = sw.switches.length > 0 ? copy.switches.count(sw.switches.length) : copy.switches.allOn;
  }
  const targets: Target[] = [
    ...bots.map((b) => {
      const look = looks[b.id];
      return { scope: "agent" as const, id: b.id, name: b.name, kind: copy.switches.bot, ...(look ? { look } : {}), ...(b.id === "exec" ? { warn: copy.switches.execWarn } : {}) };
    }),
    ...devices.map((d) => ({ scope: "device" as const, id: d.id, name: d.name, kind: copy.switches.device, ...(approvers.has(d.id) ? { warn: copy.switches.phoneWarn } : {}) })),
  ];
  const shown = new Set(targets.map((t) => `${t.scope}:${t.id}`));
  for (const x of sw?.switches ?? []) if (isScope(x.scope) && !shown.has(`${x.scope}:${x.id}`)) targets.push(orphan(x.scope, x.id));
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
      {sw?.global && <p className={c.error}>{copy.switches.stopLong}</p>}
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
      <Said outcome={on.outcome} onAgain={on.again} savedWords={copy.switches.backOnDone} />
    </Fold>
  );
}

function Item({ target, off, busy, onOff, onOn }: { target: Target; off: boolean; busy: boolean; onOff: () => void; onOn: () => void }) {
  const [sure, setSure] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const backOn = useRef<HTMLButtonElement>(null);
  // After Turn it off, focus lands on this row's Turn back on once Core says it's off.
  const landOn = useRef(false);
  useEffect(() => {
    if (!off || !landOn.current) return;
    landOn.current = false;
    backOn.current?.focus();
  }, [off]);
  return (
    <li className={`${c.item} ${s.switchItem}`} data-off={off}>
      <div className={s.switchHead}>
        {target.look ? (
          <Face name={target.name} body={target.look.body} color={target.look.colour || tokens.botPalette[0]} state={off ? "sleeping" : "idle"} size={tokens.size.faceSub} botId={target.id} />
        ) : (
          <span aria-hidden="true" />
        )}
        <div className={c.itemText}>
          <h5 className={c.itemName}>{target.name}</h5>
          <span className={c.itemSub}>
            {target.kind}
            {off && <span className={s.offChip}>{copy.switches.off}</span>}
          </span>
        </div>
        {off ? (
          <button
            ref={backOn}
            type="button"
            className={c.small}
            aria-label={copy.switches.backOnThing(target.name)}
            aria-disabled={busy || undefined}
            onClick={() => { if (!busy) onOn(); }}
          >
            {copy.switches.backOn}
          </button>
        ) : (
          <button ref={trigger} type="button" className={c.small} aria-expanded={sure} aria-label={copy.switches.turnOffThing(target.name)} onClick={() => { setSure((x) => !x); }}>
            {copy.switches.turnOff}
          </button>
        )}
      </div>
      {sure && !off && (
        <>
          <p className={c.line}>{copy.switches.effect(target.name)}</p>
          {target.warn && <p className={c.error}>{target.warn}</p>}
          <div className={c.buttons}>
            <button
              type="button"
              className={c.danger}
              aria-disabled={busy || undefined}
              onClick={() => {
                if (busy) return;
                setSure(false);
                landOn.current = true;
                onOff();
              }}
            >
              {copy.switches.turnItOff}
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
