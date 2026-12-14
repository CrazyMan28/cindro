/**
 * Voice (P01, card `voice`): your voices first, then Core's stock voices. Pick the one Cindro
 * speaks with, listen to any, rename or remove your own, add one from a file. With no voice
 * service, Listen shows the honest Set up voice card, which asks Cindro.
 */
import { useId, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { settings, you as t } from "../../../copy/strings";
import { CoreError } from "../../../protocol/contractA/errors";
import { coreWords } from "../../../services/onboarding";
import { useAskCindro } from "../../../services/settings";
import {
  readAudio,
  useVoiceActions,
  useVoices,
  VOICE_OFF,
  type VoiceRow,
} from "../../../services/you";
import { Section } from "./Section";
import * as s from "./you.css";

type Busy = { kind: "rename" | "remove"; id: string } | undefined;

function VoiceItem({
  v,
  chosen,
  busy,
  setBusy,
  fail,
  off,
}: {
  v: VoiceRow;
  chosen: boolean;
  busy: Busy;
  setBusy: (b: Busy) => void;
  fail: (e: unknown) => void;
  off: () => void;
}) {
  const act = useVoiceActions();
  const renaming = busy?.kind === "rename" && busy.id === v.id;
  const removing = busy?.kind === "remove" && busy.id === v.id;
  const onRename = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") setBusy(undefined);
    if (e.key !== "Enter") return;
    const name = e.currentTarget.value.trim();
    if (!name || name === v.label) {
      setBusy(undefined);
      return;
    }
    act.rename(v.id, name).then(() => {
      setBusy(undefined);
    }, fail);
  };
  return (
    <li className={s.voice}>
      {renaming ? (
        <input
          className={s.input}
          aria-label={t.newName(v.label)}
          defaultValue={v.label}
          autoFocus
          onKeyDown={onRename}
          onBlur={() => {
            setBusy(undefined);
          }}
        />
      ) : (
        <button
          type="button"
          role="radio"
          aria-checked={chosen}
          aria-label={v.custom ? `${v.label} · ${t.yours}` : v.label}
          tabIndex={chosen ? 0 : -1}
          className={s.voicePick}
          onClick={() => {
            if (!chosen) act.setDefault(v.id).catch(fail);
          }}
        >
          <span className={s.dot} aria-hidden="true" />
          <span className={s.voiceName}>{v.label}</span>
          {v.custom && <span className={s.tag}>{t.yours}</span>}
        </button>
      )}
      <span className={s.actions}>
        <button
          type="button"
          className={s.small}
          aria-label={t.listen(v.label)}
          onClick={() => {
            act.preview(v.id).catch((e: unknown) => {
              if (e instanceof CoreError && VOICE_OFF.has(e.code)) off();
              else fail(e);
            });
          }}
        >
          {t.listenShort}
        </button>
        {v.custom && !renaming && !removing && (
          <>
            <button
              type="button"
              className={s.small}
              aria-label={t.rename(v.label)}
              onClick={() => {
                setBusy({ kind: "rename", id: v.id });
              }}
            >
              {t.renameShort}
            </button>
            <button
              type="button"
              className={s.danger}
              aria-label={t.remove(v.label)}
              onClick={() => {
                setBusy({ kind: "remove", id: v.id });
              }}
            >
              {t.removeShort}
            </button>
          </>
        )}
        {removing && (
          <span
            className={s.line}
            role="group"
            aria-label={t.removeAsk(v.label)}
          >
            <span className={s.note}>{t.removeAsk(v.label)}</span>
            <button
              type="button"
              className={s.danger}
              onClick={() => {
                act.remove(v.id).then(() => {
                  setBusy(undefined);
                }, fail);
              }}
            >
              {t.confirmRemove(v.label)}
            </button>
            <button
              type="button"
              className={s.small}
              onClick={() => {
                setBusy(undefined);
              }}
            >
              {t.keep}
            </button>
          </span>
        )}
      </span>
    </li>
  );
}

function AddVoice({ fail }: { fail: (e: unknown) => void }) {
  const act = useVoiceActions();
  const nameId = useId();
  const [file, setFile] = useState<{ b64: string; format: string } | undefined>(
    undefined,
  );
  const [name, setName] = useState("");
  const pick = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.currentTarget.files?.[0];
    if (f) readAudio(f).then(setFile, fail);
  };
  return (
    <div className={s.field}>
      <div className={s.line}>
        <label className={s.fileLabel}>
          {t.addFromFile}
          <input
            type="file"
            accept="audio/*"
            className={s.hidden}
            onChange={pick}
          />
        </label>
        <span className={s.note}>{t.recordLater}</span>
      </div>
      {file && (
        <div className={s.line}>
          <label className={s.label} htmlFor={nameId}>
            {t.nameVoice}
          </label>
          <input
            id={nameId}
            className={s.input}
            value={name}
            onChange={(e) => {
              setName(e.currentTarget.value);
            }}
          />
          <button
            type="button"
            className={s.primary}
            disabled={!name.trim()}
            onClick={() => {
              act.create(name.trim(), file).then(() => {
                setFile(undefined);
                setName("");
              }, fail);
            }}
          >
            {t.addVoice}
          </button>
        </div>
      )}
    </div>
  );
}

export function VoiceSection() {
  const data = useVoices();
  const ask = useAskCindro();
  const [busy, setBusy] = useState<Busy>(undefined);
  const [off, setOff] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const fail = (e: unknown) => {
    setError(coreWords(e));
  };
  return (
    <Section row="voice" title={settings.rows.voice.label}>
      {off && (
        <div className={s.card}>
          <p className={s.cardTitle}>{t.voiceOff}</p>
          <p className={s.note}>{t.voiceOffWhy}</p>
          <button
            type="button"
            className={s.primary}
            onClick={() => {
              ask(settings.rows.voice.label);
            }}
          >
            {t.setUpVoice}
          </button>
        </div>
      )}
      {data && (
        <ul className={s.voices} role="radiogroup" aria-label={t.speaksWith}>
          {data.voices.map((v) => (
            <VoiceItem
              key={v.id}
              v={v}
              chosen={v.id === data.defaultId}
              busy={busy}
              setBusy={setBusy}
              fail={fail}
              off={() => {
                setOff(true);
              }}
            />
          ))}
        </ul>
      )}
      <AddVoice fail={fail} />
      {error && (
        <p className={s.refusal} role="status">
          {error}
        </p>
      )}
    </Section>
  );
}
