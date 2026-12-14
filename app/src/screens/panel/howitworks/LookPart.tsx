/**
 * Look (Bot Studio, P02): the face, name and one line; Change look unfolds the studio, whose face
 * is a live preview of every edit and of every state (See it), saved only on Save look.
 */
import { useState } from "react";
import { howItWorks as copy } from "../../../copy/strings";
import { tokens } from "../../../design/tokens";
import { Face } from "../../../face/Face";
import { stateLabel } from "../../../face/faceState";
import { faceSpec, type StateName } from "../../../face/spec";
import { type BotFacts, isHeld, useBotVoice, useCaller, useRefetchBots, useUndoToast } from "../../../services/howitworks";
import { useVoices } from "../../../services/you";
import * as p from "../panel.css";
import { Choices } from "./Choices";
import * as s from "./howitworks.css";
import { Part } from "./Part";

const SHAPES = Object.keys(copy.look.shapes) as (keyof typeof copy.look.shapes)[];

export function LookPart({ bot }: { bot: BotFacts }) {
  const [open, setOpen] = useState(false);
  return (
    <Part title={copy.parts.look}>
      {open ? (
        <Studio bot={bot} onDone={() => { setOpen(false); }} />
      ) : (
        <>
          <div className={s.lookRow}>
            <Face name={bot.identity.name} body={bot.identity.body} color={bot.identity.colour || tokens.color.mut} state="idle" size={tokens.size.faceRow} botId={bot.id} />
            <div className={s.lookText}>
              <p className={s.lookName}>{bot.identity.name}</p>
              {bot.identity.personality && <p className={s.summary}>{bot.identity.personality}</p>}
            </div>
          </div>
          <div className={s.buttons}>
            <button type="button" className={p.small} aria-expanded={false} onClick={() => { setOpen(true); }}>
              {copy.look.change}
            </button>
          </div>
        </>
      )}
    </Part>
  );
}

function Studio({ bot, onDone }: { bot: BotFacts; onDone: () => void }) {
  const before = bot.identity;
  const [name, setName] = useState(before.name);
  const [body, setBody] = useState(before.body);
  const [colour, setColour] = useState(before.colour || tokens.botPalette[0]);
  const [personality, setPersonality] = useState(before.personality);
  const [state, setState] = useState<StateName>("idle");
  const call = useCaller();
  const refetch = useRefetchBots();
  const undoToast = useUndoToast();
  const trimmed = name.trim();
  const save = async () => {
    if (!trimmed) return;
    const identity = { name: trimmed, body, colour, personality: personality.trim() };
    const r = await call.run("bots.identity.set", { id: bot.id, identity }, { reason: copy.look.reason(bot.name) });
    if (!r) return;
    refetch();
    if (isHeld(r)) return;
    undoToast(copy.look.saved(trimmed), { method: "bots.identity.set", params: { id: bot.id, identity: before }, opts: { reason: copy.look.reason(trimmed) } }, refetch);
    onDone();
  };
  return (
    <fieldset className={s.editor} aria-label={copy.look.editor(bot.name)}>
      <div className={s.lookRow}>
        <Face name={trimmed || bot.name} body={body} color={colour} state={state} size={tokens.size.facePanel} botId={`${bot.id}-preview`} />
        <Choices
          label={copy.look.seeIt}
          options={faceSpec.states.map((st) => ({ id: st, label: stateLabel(st) }))}
          value={state}
          onChange={setState}
        />
      </div>
      <label className={s.label}>
        {copy.look.name}
        <input className={p.field} value={name} maxLength={40} onChange={(e) => { setName(e.target.value); }} />
      </label>
      <div className={s.label}>
        <span>{copy.look.shape}</span>
        <Choices label={copy.look.shape} options={SHAPES.map((k) => ({ id: k, label: copy.look.shapes[k] }))} value={body as (typeof SHAPES)[number]} onChange={setBody} />
      </div>
      <div className={s.label}>
        <span>{copy.look.colour}</span>
        <Choices
          label={copy.look.colour}
          options={tokens.botPalette.map((hex, i) => ({ id: hex, label: copy.look.colours[i] ?? hex, colour: hex }))}
          value={colour}
          onChange={setColour}
        />
      </div>
      <label className={s.label}>
        {copy.look.personality}
        <input className={p.field} value={personality} maxLength={240} placeholder={copy.look.personalityHint} onChange={(e) => { setPersonality(e.target.value); }} />
      </label>
      <VoicePick bot={bot} />
      {call.error && <p className={s.error} role="alert">{call.error}</p>}
      {call.held && <p className={s.note} role="status">{copy.waiting}</p>}
      {!trimmed && <p className={s.hint}>{copy.look.noName}</p>}
      <div className={s.buttons}>
        <button type="button" className={p.primary} disabled={!trimmed || call.busy} onClick={() => { void save(); }}>
          {copy.look.save}
        </button>
        <button type="button" className={p.small} onClick={onDone}>
          {copy.look.cancel}
        </button>
      </div>
    </fieldset>
  );
}

/** "Speaks with": the voice library (P01's list); empty is Cindro's own voice. */
function VoicePick({ bot }: { bot: BotFacts }) {
  const voices = useVoices();
  const { chosen, error, pick } = useBotVoice(bot);
  return (
    <label className={s.label}>
      {copy.look.voice}
      <select className={p.field} value={chosen} onChange={(e) => { pick(e.target.value); }}>
        <option value="">{copy.look.sameAsCindro}</option>
        {voices?.voices.map((v) => (
          <option key={v.id} value={v.id}>
            {v.label}
          </option>
        ))}
      </select>
      {error && <span className={s.error}>{error}</span>}
    </label>
  );
}
