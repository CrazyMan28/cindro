/**
 * Adding a voice from a file (P01): pick a clip, name it, add it. A name Core would file under an
 * existing voice asks "This will: replace …" first (Core replaces by name without a word); a name
 * with no letter or digit, or a clip that is too big, is refused before Core is asked.
 */
import { useId, useState, type ChangeEvent } from "react";
import { you as t } from "../../../copy/strings";
import { MAX_VOICE_BYTES, readAudio, useVoiceActions, voiceIdFor, youWords, type VoiceRow } from "../../../services/you";
import { Button } from "../../../ui/Button";
import { Refusal } from "./Refusal";
import * as s from "./you.css";

export function AddVoice({ voices, onAdded }: { voices: readonly VoiceRow[]; onAdded: (id: string | undefined) => void }) {
  const act = useVoiceActions();
  const nameId = useId();
  const [file, setFile] = useState<{ b64: string; format: string } | undefined>(undefined);
  const [name, setName] = useState("");
  const [replace, setReplace] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const pick = (e: ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget;
    const f = input.files?.[0];
    // The same file can be picked again after this one.
    input.value = "";
    setError(undefined);
    if (!f) return;
    if (f.size > MAX_VOICE_BYTES) {
      setError(t.tooBig);
      return;
    }
    readAudio(f).then(setFile, (err: unknown) => {
      setError(youWords(err));
    });
  };
  const create = (clip: { b64: string; format: string }) => {
    setReplace(undefined);
    act.create(name.trim(), clip).then(
      (id) => {
        setFile(undefined);
        setName("");
        onAdded(id);
      },
      (err: unknown) => {
        setError(youWords(err));
      },
    );
  };
  const add = (clip: { b64: string; format: string }) => {
    setError(undefined);
    const id = voiceIdFor(name);
    if (!id) {
      setError(t.needLetter);
      return;
    }
    const taken = voices.find((v) => v.id === id);
    if (taken) setReplace(taken.label);
    else create(clip);
  };
  return (
    <div className={s.field}>
      <label className={s.fileLabel}>
        {t.addFromFile}
        <input type="file" accept="audio/*" className={s.hidden} onChange={pick} />
      </label>
      {file && (
        <div className={s.field}>
          <label className={s.label} htmlFor={nameId}>
            {t.nameVoice}
          </label>
          <div className={s.line}>
            <input
              id={nameId}
              className={s.input}
              value={name}
              onChange={(e) => {
                setName(e.currentTarget.value);
                setReplace(undefined);
              }}
            />
            <Button
              variant="primary"
              disabled={!name.trim()}
              onClick={() => {
                add(file);
              }}
            >
              {t.addVoice}
            </Button>
          </div>
        </div>
      )}
      {file && replace && (
        <div className={s.ask} role="group" aria-label={t.replaceAsk(replace)}>
          <p className={s.cardTitle}>{t.replaceAsk(replace)}</p>
          <span className={s.line}>
            <Button
              variant="danger"
              onClick={() => {
                create(file);
              }}
            >
              {t.confirmReplace(replace)}
            </Button>
            <Button
              variant="quiet"
              onClick={() => {
                setReplace(undefined);
              }}
            >
              {t.keep}
            </Button>
          </span>
        </div>
      )}
      {error && <Refusal text={error} />}
    </div>
  );
}
