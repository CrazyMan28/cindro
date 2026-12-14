/**
 * Call voice (P09): each bot line's voice and speed on calls. There's no sample to play: Core's
 * phone.http turns audio into text (a Core gap). The bot's own Cindro voice is on its page.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useId } from "react";
import { phoneWords as copy } from "../../../copy/strings";
import type { CallLine } from "../../../protocol/contractA/methods/phone";
import { qk } from "../../../query/keys";
import { hasLine, lineName, lineVoice, lineVoicePath, phoneRefusal, PHONE_PATHS, SPEEDS, type SpeedId, useCallSettings, usePhoneApi, usePhoneWrite, type Voice, voicesOf } from "../../../services/phone";
import { Segmented } from "../../../ui/Segmented";
import * as c from "../connected/connected.css";
import { Fold } from "../safety/parts";

const w = copy.voice;
const SPEED_IDS = Object.keys(SPEEDS) as SpeedId[];

export function CallVoiceFold({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const client = useQueryClient();
  const settings = useCallSettings();
  const voices = usePhoneApi(PHONE_PATHS.voices, open);
  const lines = settings.data?.bots.filter(hasLine) ?? [];
  return (
    <Fold row="calls-voice" title={w.title} line={w.line} open={open} onToggle={onToggle} onRetry={() => { void client.invalidateQueries({ queryKey: qk.phoneSet() }); }}>
      {voices.error ? (
        <p className={c.hint}>{phoneRefusal(voices.error)}</p>
      ) : lines.length === 0 ? (
        <p className={c.hint}>{w.none}</p>
      ) : (
        <ul className={c.list} aria-label={w.title}>
          {lines.map((b) => (
            <LineVoice key={b.extension} line={b} voices={voicesOf(voices.data)} />
          ))}
        </ul>
      )}
    </Fold>
  );
}

function LineVoice({ line, voices }: { line: CallLine; voices: readonly Voice[] }) {
  const path = lineVoicePath(line.extension);
  const q = usePhoneApi(path);
  const write = usePhoneWrite();
  const id = useId();
  const name = lineName(line);
  const now = lineVoice(q.data);
  return (
    <li className={c.item}>
      <h5 className={c.itemName}>{name}</h5>
      <div className={c.label}>
        <label htmlFor={id}>{w.voice(name)}</label>
        <select id={id} className={c.input} value={now.voiceId} onChange={(e) => { void write.write("PUT", path, { voiceId: e.target.value || null }); }}>
          <option value="">{w.default}</option>
          {voices.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </select>
      </div>
      <Segmented<SpeedId>
        label={w.speed(name)}
        options={SPEED_IDS.map((sp) => ({ id: sp, label: w.speeds[sp] }))}
        value={q.data ? now.speed : undefined}
        onChange={(sp) => { void write.write("PUT", path, { speed: SPEEDS[sp] }); }}
      />
      {write.error && (
        <p role="alert" className={c.error}>
          {write.error}
        </p>
      )}
    </li>
  );
}
