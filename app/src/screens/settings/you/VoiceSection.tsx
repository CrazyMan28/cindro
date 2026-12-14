/**
 * Voice (P01, card `voice`): who Cindro speaks with. The first view shows your own voices and the
 * chosen one; "All voices" folds out Core's stock voices and adding one from a file. The list is
 * one radio group with one tab stop: the arrows move focus, Space or Enter picks (picking changes
 * Core, so arrows never do). Listen plays on one player. Your own voice's Rename and Remove sit
 * behind its "…" button; removing asks "This will: …" in its own block. With no voice service,
 * the honest Set up voice card appears by the voice you tried, and asks Cindro in full.
 */
import { AnimatePresence, motion as m } from "motion/react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { settings, you as t } from "../../../copy/strings";
import { motion } from "../../../design/motion";
import { useAskCindro } from "../../../services/settings";
import {
  isVoiceOff,
  useAssistantName,
  useUndoToast,
  useVoiceActions,
  useVoicePlayer,
  useVoices,
  voiceIdFor,
  youWords,
  type VoiceRow,
} from "../../../services/you";
import { Button } from "../../../ui/Button";
import { rovingTarget } from "../../../ui/roving";
import { AddVoice } from "./AddVoice";
import { Refusal } from "./Refusal";
import { Section } from "./Section";
import * as s from "./you.css";

type Busy = { kind: "menu" | "rename" | "remove"; id: string } | undefined;
type Focus = { id: string; what: "pick" | "rename" | "menu" } | { id: undefined; what: "first" };

/** Where a note about one voice goes: under that voice, or under the list. */
type Note = { at: string; kind: "off" } | { at: string; kind: "error"; text: string };

function VoiceItem({
  v,
  chosen,
  tabbable,
  busy,
  setBusy,
  note,
  playing,
  voices,
  onPick,
  onListen,
  onRename,
  onRemove,
  onArrow,
  onSetUp,
  onFocusPick,
}: {
  v: VoiceRow;
  chosen: boolean;
  tabbable: boolean;
  busy: Busy;
  setBusy: (b: Busy) => void;
  note: Note | undefined;
  playing: boolean;
  voices: readonly VoiceRow[];
  onPick: () => void;
  onListen: () => void;
  onRename: (name: string) => void;
  onRemove: () => void;
  onArrow: (e: KeyboardEvent<HTMLButtonElement>) => void;
  onSetUp: () => void;
  onFocusPick: () => void;
}) {
  const menuId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [refused, setRefused] = useState<string | undefined>(undefined);
  const open = busy?.id === v.id ? busy.kind : undefined;
  useEffect(() => {
    if (open === "rename") input.current?.focus();
  }, [open]);
  // Cancelling a rename or a remove goes back to the voice's menu, where it started.
  const cancel = () => {
    setBusy({ kind: "menu", id: v.id });
    setRefused(undefined);
  };
  const tryRename = (raw: string) => {
    const name = raw.trim();
    if (!name || name === v.label) {
      cancel();
      return;
    }
    const id = voiceIdFor(name);
    if (!id) {
      setRefused(t.needLetter);
      return;
    }
    const taken = voices.find((x) => x.id === id && x.id !== v.id);
    if (taken) {
      setRefused(t.voiceTaken(taken.label));
      return;
    }
    setRefused(undefined);
    onRename(name);
  };
  const onRenameKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      // Esc closes the rename only, never the whole sheet.
      e.preventDefault();
      e.stopPropagation();
      cancel();
      return;
    }
    if (e.key === "Enter") tryRename(e.currentTarget.value);
  };
  return (
    <div className={s.voice} data-voice={v.id}>
      {open === "rename" ? (
        <input
          className={s.input}
          aria-label={t.newName(v.label)}
          ref={input}
          defaultValue={v.label}
          onKeyDown={onRenameKey}
          onBlur={() => {
            // Leaving the field (a click elsewhere) closes the rename where focus went.
            setBusy(undefined);
            setRefused(undefined);
          }}
        />
      ) : (
        <button
          type="button"
          role="radio"
          aria-checked={chosen}
          aria-label={v.custom ? `${v.label} · ${t.yours}` : v.label}
          tabIndex={tabbable ? 0 : -1}
          className={s.voicePick}
          onClick={onPick}
          onKeyDown={onArrow}
          onFocus={onFocusPick}
        >
          <span className={s.dot} aria-hidden="true" />
          <span className={s.voiceName}>{v.label}</span>
          {v.custom && <span className={s.tag}>{t.yours}</span>}
        </button>
      )}
      <span className={s.line}>
        <button
          type="button"
          className={s.small}
          aria-label={t.listen(v.label)}
          aria-pressed={playing}
          onClick={onListen}
        >
          {playing ? t.stopShort : t.listenShort}
        </button>
        {v.custom && (
          <button
            type="button"
            className={s.small}
            aria-label={t.change(v.label)}
            aria-expanded={open === "menu"}
            aria-controls={menuId}
            data-menu={v.id}
            onClick={() => {
              setBusy(open === "menu" ? undefined : { kind: "menu", id: v.id });
            }}
          >
            …
          </button>
        )}
      </span>
      {v.custom && open === "menu" && (
        <span id={menuId} className={`${s.rowBlock} ${s.actions}`}>
          <button
            type="button"
            className={s.small}
            aria-label={t.rename(v.label)}
            data-rename={v.id}
            onClick={() => {
              setBusy({ kind: "rename", id: v.id });
            }}
          >
            {t.renameShort}
          </button>
          <button
            type="button"
            className={s.small}
            aria-label={t.remove(v.label)}
            onClick={() => {
              setBusy({ kind: "remove", id: v.id });
            }}
          >
            {t.removeShort}
          </button>
        </span>
      )}
      {open === "remove" && (
        <div
          className={`${s.rowBlock} ${s.ask}`}
          role="group"
          aria-label={t.removeAsk(v.label)}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            e.stopPropagation();
            cancel();
          }}
        >
          <p className={s.cardTitle}>{t.removeAsk(v.label)}</p>
          <span className={s.line}>
            <Button variant="danger" onClick={onRemove}>
              {t.confirmRemove(v.label)}
            </Button>
            <Button variant="quiet" onClick={cancel}>
              {t.keep}
            </Button>
          </span>
        </div>
      )}
      {refused && (
        <div className={s.rowBlock}>
          <Refusal text={refused} />
        </div>
      )}
      {note?.kind === "error" && (
        <div className={s.rowBlock}>
          <Refusal text={note.text} />
        </div>
      )}
      <AnimatePresence initial={false}>
        {note?.kind === "off" && (
          <m.div
            key="off"
            className={`${s.rowBlock} ${s.card}`}
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={motion.land}
          >
            <p className={s.cardTitle}>{t.voiceOff}</p>
            <p className={s.note}>{t.voiceOffWhy}</p>
            <Button variant="primary" onClick={onSetUp}>
              {t.setUpVoice}
            </Button>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function VoiceSection() {
  const { data, retry } = useVoices();
  const who = useAssistantName();
  const act = useVoiceActions();
  const player = useVoicePlayer();
  const undo = useUndoToast();
  const ask = useAskCindro();
  const labelId = useId();
  const foldId = useId();
  const group = useRef<HTMLDivElement>(null);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState<Busy>(undefined);
  const [note, setNote] = useState<Note | undefined>(undefined);
  const [focus, setFocus] = useState<Focus | undefined>(undefined);
  // The radio focus sits on while arrows move it (picking waits for Space or Enter).
  const [roving, setRoving] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (!focus) return;
    const root = group.current;
    if (!root) return;
    const at = focus.id === undefined ? undefined : root.querySelector<HTMLElement>(`[data-voice="${CSS.escape(focus.id)}"]`);
    let el: HTMLElement | null | undefined;
    if (focus.what === "first") el = root.querySelector<HTMLElement>("[role=radio][tabindex='0']");
    else if (focus.what === "pick") el = at?.querySelector<HTMLElement>("[role=radio]");
    else if (focus.what === "menu") el = at?.querySelector<HTMLElement>("[data-menu]");
    else el = at?.querySelector<HTMLElement>("[data-rename]") ?? at?.querySelector<HTMLElement>("[data-menu]");
    el?.focus();
  }, [focus]);

  const fail = (at: string) => (e: unknown) => {
    if (isVoiceOff(e)) setNote({ at, kind: "off" });
    else setNote({ at, kind: "error", text: youWords(e) });
  };
  const voices = data?.voices ?? [];
  const shown = voices.filter((v) => all || v.custom || v.id === data?.defaultId);
  const stock = voices.filter((v) => !v.custom).length;
  const chosenAt = shown.findIndex((v) => v.id === data?.defaultId);
  const stop = shown.find((v) => v.id === roving)?.id ?? shown[Math.max(0, chosenAt)]?.id;

  const onArrow = (i: number) => (e: KeyboardEvent<HTMLButtonElement>) => {
    const to = rovingTarget(e.key, i, shown.length, "vertical");
    if (to === undefined) return;
    e.preventDefault();
    const v = shown[to];
    if (!v) return;
    setRoving(v.id);
    group.current?.querySelector<HTMLElement>(`[data-voice="${CSS.escape(v.id)}"] [role=radio]`)?.focus();
  };
  const pick = (v: VoiceRow) => {
    if (v.id === data?.defaultId) return;
    setNote(undefined);
    act.setDefault(v.id).then((was) => {
      undo(t.voiceChosen(who, v.label), () => act.setDefault(was ?? "jarvice"));
    }, fail(v.id));
  };
  const listen = (v: VoiceRow) => {
    if (player.playing?.id === v.id) {
      player.stop();
      return;
    }
    setNote(undefined);
    player.play(v.id).catch(fail(v.id));
  };
  const rename = (v: VoiceRow, name: string) => {
    act.rename(v.id, name).then((id) => {
      setBusy(undefined);
      setFocus({ id, what: "pick" });
      undo(t.voiceRenamed(name), () => act.rename(id, v.label));
    }, fail(v.id));
  };
  const remove = (v: VoiceRow) => {
    act.remove(v.id).then(() => {
      setBusy(undefined);
      setFocus({ id: undefined, what: "first" });
    }, fail(v.id));
  };

  return (
    <Section row="voice" title={settings.rows.voice.label} loading={!data} onRetry={retry} lines={3}>
      <div className={s.field}>
        <span id={labelId} className={s.question}>
          {t.speaksWith(who)}
        </span>
        <div ref={group} role="radiogroup" aria-labelledby={labelId} className={s.voices}>
          <AnimatePresence initial={false}>
            {shown.map((v, i) => (
              <m.div
                key={v.id}
                layout="position"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={motion.card}
              >
                <VoiceItem
                  v={v}
                  chosen={v.id === data?.defaultId}
                  tabbable={v.id === stop}
                  busy={busy}
                  setBusy={(b) => {
                    const was = busy;
                    setBusy(b);
                    if (b?.kind === "menu" && was?.kind === "rename") setFocus({ id: was.id, what: "rename" });
                  }}
                  note={note?.at === v.id ? note : undefined}
                  playing={player.playing?.id === v.id}
                  voices={voices}
                  onPick={() => {
                    pick(v);
                  }}
                  onListen={() => {
                    listen(v);
                  }}
                  onRename={(name) => {
                    rename(v, name);
                  }}
                  onRemove={() => {
                    remove(v);
                  }}
                  onArrow={onArrow(i)}
                  onSetUp={() => {
                    ask(settings.rows.voice.label, t.setUpVoiceAsk);
                  }}
                  onFocusPick={() => {
                    setRoving(v.id);
                  }}
                />
              </m.div>
            ))}
          </AnimatePresence>
        </div>
        {shown.length === 0 && <p className={s.note}>{t.pickVoice(who)}</p>}
      </div>
      <div className={s.foot}>
        <Button
          variant="quiet"
          aria-expanded={all}
          aria-controls={foldId}
          onClick={() => {
            setAll(!all);
          }}
        >
          {t.allVoices(stock)}
        </Button>
      </div>
      {all && (
        <div id={foldId}>
          <AddVoice
            voices={voices}
            onAdded={(id) => {
              if (id) setFocus({ id, what: "pick" });
            }}
          />
        </div>
      )}
    </Section>
  );
}
