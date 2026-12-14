/**
 * Safety (P06 review fixes): this bot's own safety, on its page (BRIEF §2 rule 2). How much it
 * does alone (the same as everyone, or its own step: `policy.mode.set` with its id, held like any
 * security change); its Off switch; and which teammates it may hand work to (`team.links.*`).
 */
import { useRef, useState } from "react";
import { connected as common, safety as copy } from "../../../copy/strings";
import { qk } from "../../../query/keys";
import type { BotFacts } from "../../../services/howitworks";
import { MODE_ORDER, type Teammate, useChange, usePolicyMode, useSwitches, useTeammates } from "../../../services/safety";
import * as c from "../../settings/connected/connected.css";
import { type Chip, Chips, Said } from "../../settings/safety/parts";
import * as s from "./howitworks.css";
import { Part } from "./Part";

const INHERIT = "inherit";
const CHIPS: readonly Chip<string>[] = [{ id: INHERIT, label: copy.bot.same }, ...MODE_ORDER.map((id) => ({ id, label: copy.modes.words[id] ?? id }))];
const REREAD = [qk.policyMode(), qk.safety()] as const;

export function SafetyPart({ bot }: { bot: BotFacts }) {
  return (
    <Part title={copy.bot.title}>
      <Step bot={bot} />
      <OffSwitch bot={bot} />
      <Teammates bot={bot} />
    </Part>
  );
}

function Step({ bot }: { bot: BotFacts }) {
  const data = usePolicyMode();
  const change = useChange("policy.mode.set", REREAD);
  const own = data?.bots.find((b) => b.id === bot.id);
  if (!own) return null;
  const saved = own.inherits_global || !own.override ? INHERIT : own.override;
  // While its change waits for your OK, the chips show what was asked and can't move.
  const asked = change.busy && change.pending?.bot_id === bot.id ? change.pending.mode : undefined;
  const value = asked ?? saved;
  // A step the ladder doesn't name stays chosen rather than reading as "Same as everyone".
  const chips = CHIPS.some((x) => x.id === saved) ? CHIPS : [...CHIPS, { id: saved, label: copy.modes.words[saved] ?? copy.bot.other }];
  const meant = value === INHERIT ? own.global_mode : value;
  const held = own.effective_mode && own.effective_mode !== meant ? copy.modes.words[own.effective_mode] : undefined;
  return (
    <>
      <Chips
        label={copy.bot.steps(bot.name)}
        chips={chips}
        value={value}
        disabled={change.busy}
        onChange={(mode) => { if (!change.busy) void change.run({ mode, bot_id: bot.id }); }}
      />
      {held && <p className={s.hint}>{copy.bot.held(held)}</p>}
      <Said outcome={change.outcome} onAgain={change.again} />
    </>
  );
}

function OffSwitch({ bot }: { bot: BotFacts }) {
  const sw = useSwitches();
  const off = useChange("killswitch.set", [qk.switches(), qk.safety()]);
  const on = useChange("killswitch.clear", [qk.switches(), qk.safety()]);
  const [sure, setSure] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  if (!sw) return null;
  const isOff = sw.switches.some((x) => x.scope === "agent" && x.id === bot.id);
  const busy = off.busy || on.busy;
  return (
    <>
      {isOff ? (
        <div className={s.buttons}>
          <p className={s.note}>{copy.bot.off(bot.name)}</p>
          <button type="button" className={c.small} aria-disabled={busy || undefined} onClick={() => { if (!busy) void on.run({ scope: "agent", id: bot.id }); }}>
            {copy.switches.backOnThing(bot.name)}
          </button>
        </div>
      ) : (
        <div className={s.buttons}>
          <button ref={trigger} type="button" className={c.small} aria-expanded={sure} onClick={() => { setSure((x) => !x); }}>
            {copy.switches.turnOffThing(bot.name)}
          </button>
        </div>
      )}
      {sure && !isOff && (
        <>
          <p className={s.summary}>{copy.switches.effect(bot.name)}</p>
          {bot.exec && <p className={s.error}>{copy.switches.execWarn}</p>}
          <div className={s.buttons}>
            <button
              type="button"
              className={c.danger}
              aria-disabled={busy || undefined}
              onClick={() => {
                if (busy) return;
                setSure(false);
                void off.run({ scope: "agent", id: bot.id });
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
      <Said outcome={off.outcome} onAgain={off.again} savedWords={copy.switches.turnedOff} />
      <Said outcome={on.outcome} onAgain={on.again} savedWords={copy.switches.backOnDone} />
    </>
  );
}

function Teammates({ bot }: { bot: BotFacts }) {
  const { mates, change } = useTeammates(bot.id);
  if (!mates || mates.length === 0) return null;
  return (
    <>
      <div role="group" aria-label={copy.bot.teammates(bot.name)} className={s.editor}>
        <p className={s.subhead}>{copy.bot.teammates(bot.name)}</p>
        {mates.map((m) => (
          <Mate key={m.id} mate={m} busy={change.busy} onFlip={() => { void change.run({ a: bot.id, b: m.id, linked: !m.linked }); }} />
        ))}
        <p className={s.hint}>{copy.bot.always}</p>
      </div>
      <Said outcome={change.outcome} onAgain={change.again} />
    </>
  );
}

function Mate({ mate, busy, onFlip }: { mate: Teammate; busy: boolean; onFlip: () => void }) {
  const locked = mate.always || busy;
  return (
    <div className={s.item}>
      <span className={s.itemText}>{mate.name}</span>
      <button
        type="button"
        role="switch"
        aria-checked={mate.linked}
        aria-label={mate.name}
        aria-disabled={locked || undefined}
        className={c.switchTrack}
        onClick={() => { if (!locked) onFlip(); }}
      >
        <span className={c.switchKnob} />
      </button>
    </div>
  );
}
