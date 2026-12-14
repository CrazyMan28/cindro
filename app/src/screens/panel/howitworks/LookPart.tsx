/**
 * Look (Bot Studio, P02): one line (shape, colour, voice) under the panel's own face and name.
 * Change look unfolds the studio: a large face on its own stage that previews every edit and
 * five states (See it, or Play every state), then name, shape, colour, personality and voice,
 * all saved only on Save look, with one Undo.
 */
import { useEffect, useState } from "react";
import { howItWorks as copy } from "../../../copy/strings";
import { ms } from "../../../design/motion";
import { tokens } from "../../../design/tokens";
import { Face } from "../../../face/Face";
import { stateLabel } from "../../../face/faceState";
import { faceSpec, type StateName } from "../../../face/spec";
import { type BotFacts, useSaveLook } from "../../../services/howitworks";
import { useVoices } from "../../../services/you";
import * as p from "../panel.css";
import { Choices } from "./Choices";
import * as s from "./howitworks.css";
import { escCloses, useFirstFocus, useFold } from "./fold";
import { HeldNote, Part, Refusal, Unfold } from "./Part";

const SHAPES = Object.keys(copy.look.shapes);
/** The states a person picks to see; Play every state shows them all. */
const SEE: readonly StateName[] = ["idle", "listening", "thinking", "working", "blocked"];

const colourName = (hex: string) => {
  const i = tokens.botPalette.findIndex((c) => c.toLowerCase() === hex.toLowerCase());
  return i >= 0 ? (copy.look.colours[i] ?? copy.look.ownColour) : copy.look.ownColour;
};

export function LookPart({ bot }: { bot: BotFacts }) {
  const fold = useFold();
  const voices = useVoices().data;
  const voiceLabel = voices?.voices.find((v) => v.id === bot.voiceId)?.label ?? bot.voiceId;
  const voice = bot.voiceId ? copy.look.ownVoice(voiceLabel) : bot.exec ? copy.look.cindrosVoice : copy.look.sameVoice;
  return (
    <Part title={copy.parts.look}>
      <p className={s.summary}>{copy.look.line(copy.look.shapes[bot.body] ?? copy.look.shapes.blob ?? "", colourName(bot.colour), voice)}</p>
      <div className={s.buttons}>
        <button id={fold.id} type="button" className={p.small} aria-expanded={fold.open} onClick={fold.toggle}>
          {copy.look.change}
        </button>
      </div>
      {fold.open && <Studio bot={bot} onDone={fold.close} />}
    </Part>
  );
}

function Studio({ bot, onDone }: { bot: BotFacts; onDone: () => void }) {
  const before = bot.identity;
  const [name, setName] = useState(before.name);
  const [body, setBody] = useState(before.body);
  const [colour, setColour] = useState(before.colour);
  const [personality, setPersonality] = useState(before.personality);
  const [voiceId, setVoiceId] = useState(bot.voiceId);
  const [state, setState] = useState<StateName>("idle");
  const [step, setStep] = useState<number | undefined>(undefined);
  const first = useFirstFocus<HTMLInputElement>();
  const look = useSaveLook(bot);
  const voices = useVoices().data;
  // Play every state: one state per `seeIt`, then back to the one chosen.
  useEffect(() => {
    if (step === undefined) return;
    const t = setTimeout(() => { setStep(step + 1 < faceSpec.states.length ? step + 1 : undefined); }, ms("seeIt"));
    return () => { clearTimeout(t); };
  }, [step]);
  const shown = step === undefined ? state : (faceSpec.states[step] ?? state);
  const trimmed = name.trim();
  const save = async () => {
    if (!trimmed) return;
    const done = await look.save({ identity: { name: trimmed, body, colour, personality: personality.trim() }, voiceId });
    if (done) onDone();
  };
  const defaultVoice = voices?.voices.find((v) => v.id === voices.defaultId)?.label;
  const sameLabel = bot.exec ? (defaultVoice ? copy.look.cindrosOwn(defaultVoice) : copy.look.cindrosVoice) : defaultVoice ? copy.look.sameAs(defaultVoice) : copy.look.sameVoice;
  return (
    <Unfold>
      <fieldset className={s.editor} aria-label={copy.look.editor(bot.name)} onKeyDown={escCloses(onDone)}>
        <div className={s.stage}>
          <Face name={trimmed || bot.name} body={body || bot.body} color={colour || bot.colour || tokens.color.mut} state={shown} size={tokens.size.faceStudio} botId={`${bot.id}-preview`} />
          <Choices label={copy.look.seeIt} options={SEE.map((st) => ({ id: st, label: stateLabel(st) }))} value={step === undefined ? state : undefined} onChange={(st) => { setStep(undefined); setState(st); }} />
          <button type="button" className={p.small} onClick={() => { setStep(0); }}>
            {copy.look.play}
          </button>
        </div>
        <label className={s.label}>
          {copy.look.name}
          <input ref={first} className={p.field} value={name} maxLength={40} onChange={(e) => { setName(e.target.value); }} />
        </label>
        <div className={s.label}>
          <span className={s.caption}>{copy.look.shape}</span>
          <Choices label={copy.look.shape} options={SHAPES.map((k) => ({ id: k, label: copy.look.shapes[k] ?? k }))} value={body || undefined} onChange={setBody} />
        </div>
        <div className={s.label}>
          <span className={s.caption}>{copy.look.colour}</span>
          <Choices
            label={copy.look.colour}
            options={tokens.botPalette.map((hex, i) => ({ id: hex, label: copy.look.colours[i] ?? copy.look.ownColour, colour: hex }))}
            value={colour || undefined}
            onChange={setColour}
          />
        </div>
        <label className={s.label}>
          {copy.look.personality}
          <input className={p.field} value={personality} maxLength={240} placeholder={copy.look.personalityHint} onChange={(e) => { setPersonality(e.target.value); }} />
        </label>
        <label className={s.label}>
          {copy.look.voice}
          <select className={p.field} value={voiceId} onChange={(e) => { setVoiceId(e.target.value); }}>
            <option value="">{sameLabel}</option>
            {voices?.voices.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </select>
        </label>
        <Refusal error={look.error} />
        <HeldNote held={look.held} onCancel={look.cancelAsk} />
        {!trimmed && <p className={s.hint}>{copy.look.noName}</p>}
        <div className={s.buttons}>
          <button type="button" className={p.primary} disabled={!trimmed || look.busy} onClick={() => { void save(); }}>
            {copy.look.save}
          </button>
          <button type="button" className={p.small} onClick={onDone}>
            {copy.look.cancel}
          </button>
        </div>
      </fieldset>
    </Unfold>
  );
}
