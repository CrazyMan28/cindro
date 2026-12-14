/**
 * Keys (P07): the keys Core holds, by service (Core never says more than saved or not), and one
 * Add a key for the rest. Add or Replace takes the key from one SecureField at send, in a secure
 * call; Remove says what it will do first. How a change went shows in that key's own row, with
 * Try again (the field comes back empty: the key was never kept).
 */
import { useQueryClient } from "@tanstack/react-query";
import { Check, Trash2 } from "lucide-react";
import { useId, useRef, useState } from "react";
import { vault as copy } from "../../../copy/strings";
import { qk } from "../../../query/keys";
import { KEY_SLOTS, keyLabel, useKeyChange } from "../../../services/vault";
import { useCoreSettings } from "../../../services/settings";
import { SecureField, type SecureFieldHandle } from "../../../ui/SecureField";
import * as c from "../connected/connected.css";
import { Said } from "../safety/parts";
import { InnerFold } from "./InnerFold";
import * as v from "./vault.css";

type Editing = { kind: "set" | "remove"; slot: string } | { kind: "add"; slot: string | undefined } | undefined;

export function KeysFold({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const client = useQueryClient();
  const settings = useCoreSettings();
  const keys = settings.data?.api_keys_set;
  const change = useKeyChange();
  const [editing, setEditing] = useState<Editing>(undefined);
  /** The key the last change was for: its row shows how it went. */
  const [active, setActive] = useState<string | undefined>(undefined);
  const saved = KEY_SLOTS.filter((s) => keys?.[s] === true);
  const showing = active && change.outcome.kind !== "idle" && !saved.includes(active as (typeof KEY_SLOTS)[number]) ? [...saved, active] : saved;
  const rest = KEY_SLOTS.filter((s) => keys?.[s] !== true);
  const line = keys ? copy.keys.count(saved.length) : undefined;

  const send = (slot: string, value: string) => {
    setEditing(undefined);
    setActive(slot);
    void change.run({ patch: { api_keys: { [slot]: value } } });
  };
  const tryAgain = (slot: string) => {
    change.clear();
    setEditing(keys?.[slot] === true ? { kind: "set", slot } : { kind: "add", slot });
  };

  return (
    <InnerFold
      row="vault-keys"
      title={copy.keys.title}
      line={line}
      failed={settings.isError ? copy.cantRead : undefined}
      onRetry={() => { void client.invalidateQueries({ queryKey: qk.coreSettings() }); }}
      open={open}
      onToggle={onToggle}
    >
      {showing.length === 0 && <p className={c.hint}>{copy.keys.none}</p>}
      <ul className={c.list} aria-label={copy.keys.title}>
        {showing.map((slot) => {
          const name = keyLabel(slot);
          const isSaved = keys?.[slot] === true;
          const here = editing && editing.kind !== "add" && editing.slot === slot ? editing.kind : undefined;
          const mine = active === slot;
          return (
            <li key={slot} className={c.item}>
              <div className={v.row}>
                <div className={v.rowText}>
                  <span className={c.itemName}>{name}</span>
                  {isSaved ? (
                    <span className={`${c.good} ${v.state}`}>
                      <Check className={v.glyph} aria-hidden="true" />
                      {copy.keys.saved}
                    </span>
                  ) : (
                    <span className={c.itemSub}>{copy.keys.notSaved}</span>
                  )}
                </div>
                {isSaved && (
                  <div className={v.rowEnd}>
                    <button
                      type="button"
                      className={c.small}
                      aria-expanded={here === "set"}
                      aria-label={copy.keys.replace(name)}
                      onClick={() => { setEditing(here === "set" ? undefined : { kind: "set", slot }); }}
                    >
                      {copy.keys.replaceShort}
                    </button>
                    <button
                      type="button"
                      className={v.icon}
                      aria-expanded={here === "remove"}
                      aria-label={copy.keys.removeThing(name)}
                      onClick={() => { setEditing(here === "remove" ? undefined : { kind: "remove", slot }); }}
                    >
                      <Trash2 className={v.glyph} aria-hidden="true" />
                    </button>
                  </div>
                )}
              </div>
              {here === "set" && <KeyForm title={copy.keys.replace(name)} slot={slot} busy={change.busy} onSave={send} onCancel={() => { setEditing(undefined); }} />}
              {here === "remove" && (
                <>
                  <p className={c.line}>{copy.keys.removeEffect(name)}</p>
                  <div className={c.buttons}>
                    <button type="button" className={c.danger} aria-disabled={change.busy || undefined} onClick={() => { if (!change.busy) send(slot, ""); }}>
                      {copy.remove}
                    </button>
                    <button type="button" className={c.quiet} onClick={() => { setEditing(undefined); }}>
                      {copy.cancel}
                    </button>
                  </div>
                </>
              )}
              {mine && change.outcome.kind !== "idle" && (
                <div className={c.buttons}>
                  <Said outcome={change.outcome} onAgain={change.again} canAgain={false} />
                  {(change.outcome.kind === "failed" || change.outcome.kind === "withdrawn" || change.outcome.kind === "ranOut" || change.outcome.kind === "saidNo") && (
                    <button type="button" className={c.small} aria-label={copy.keys.again(name)} onClick={() => { tryAgain(slot); }}>
                      {copy.keys.againShort}
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {editing?.kind === "add" ? (
        <KeyForm title={copy.keys.addOne} choices={rest} slot={editing.slot} busy={change.busy} onSave={send} onCancel={() => { setEditing(undefined); }} />
      ) : (
        rest.length > 0 && (
          <div className={c.buttons}>
            <button type="button" className={c.small} onClick={() => { setEditing({ kind: "add", slot: undefined }); }}>
              {copy.keys.addOne}
            </button>
          </div>
        )
      )}
    </InnerFold>
  );
}

/** One key's field; Add a key first asks which service. */
function KeyForm({ title, choices, slot: first, busy, onSave, onCancel }: {
  title: string;
  /** The services to choose from (Add a key); none for Replace. */
  choices?: readonly string[];
  slot: string | undefined;
  busy: boolean;
  onSave: (slot: string, value: string) => void;
  onCancel: () => void;
}) {
  const field = useRef<SecureFieldHandle>(null);
  const [slot, setSlot] = useState<string | undefined>(first);
  const [filled, setFilled] = useState(false);
  const group = useId();
  const ready = !busy && filled && slot !== undefined;
  const save = () => {
    if (!ready) return;
    const value = field.current?.take() ?? "";
    if (value) onSave(slot, value);
  };
  return (
    <fieldset className={c.form}>
      <legend className={c.legend}>{title}</legend>
      {choices && (
        <div role="radiogroup" aria-labelledby={group} className={c.label}>
          <span id={group} className={v.choicesLegend}>
            {copy.keys.which}
          </span>
          <div className={v.choices}>
            {choices.map((s) => (
              <label key={s} className={v.choice}>
                <input
                  type="radio"
                  className={v.choiceInput}
                  name={group}
                  checked={slot === s}
                  onChange={() => { setSlot(s); }}
                />
                {keyLabel(s)}
              </label>
            ))}
          </div>
        </div>
      )}
      {slot !== undefined && (
        <label className={c.label}>
          {copy.keys.field(keyLabel(slot))}
          <SecureField key={slot} ref={field} label={copy.keys.field(keyLabel(slot))} onShape={(sh) => { setFilled(sh.length > 0); }} />
        </label>
      )}
      <p className={c.hint}>{copy.keys.hint}</p>
      <div className={c.buttons}>
        <button type="button" className={c.primary} aria-disabled={!ready || undefined} onClick={save}>
          {copy.save}
        </button>
        <button type="button" className={c.quiet} onClick={onCancel}>
          {copy.cancel}
        </button>
      </div>
    </fieldset>
  );
}
