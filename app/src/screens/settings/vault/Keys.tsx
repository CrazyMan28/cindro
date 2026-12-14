/**
 * Keys (P07): each service's key, saved or not (Core never says more). Add or Replace takes the
 * key from one SecureField at send, in a secure call; Remove says what it will do first. Either
 * change may wait for your OK.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { vault as copy } from "../../../copy/strings";
import { qk } from "../../../query/keys";
import { KEY_SLOTS, keyLabel, useKeyChange, useKeysSet } from "../../../services/vault";
import { SecureField, type SecureFieldHandle } from "../../../ui/SecureField";
import * as c from "../connected/connected.css";
import { Fold, Said } from "../safety/parts";

type Editing = { slot: string; kind: "set" | "remove" } | undefined;

export function KeysFold({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const client = useQueryClient();
  const keys = useKeysSet();
  const change = useKeyChange();
  const [editing, setEditing] = useState<Editing>(undefined);
  const line = keys ? copy.keys.count(Object.values(keys).filter(Boolean).length) : undefined;

  const send = (slot: string, value: string) => {
    setEditing(undefined);
    void change.run({ patch: { api_keys: { [slot]: value } } });
  };

  return (
    <Fold row="vault-keys" title={copy.keys.title} line={line} open={open} onToggle={onToggle} onRetry={() => { void client.invalidateQueries({ queryKey: qk.coreSettings() }); }}>
      <ul className={c.list} aria-label={copy.keys.title}>
        {KEY_SLOTS.map((slot) => {
          const name = keyLabel(slot);
          const saved = keys?.[slot] === true;
          const here = editing?.slot === slot ? editing.kind : undefined;
          return (
            <li key={slot} className={c.item}>
              <div className={c.itemHead}>
                <div className={c.itemText}>
                  <h5 className={c.itemName}>{name}</h5>
                  <span className={saved ? c.badgeGood : c.itemSub}>{saved ? copy.keys.saved : copy.keys.notSaved}</span>
                </div>
                <div className={c.buttons}>
                  <button
                    type="button"
                    className={c.small}
                    aria-expanded={here === "set"}
                    aria-label={saved ? copy.keys.replace(name) : copy.keys.add(name)}
                    onClick={() => { setEditing(here === "set" ? undefined : { slot, kind: "set" }); }}
                  >
                    {saved ? copy.keys.replaceShort : copy.keys.addShort}
                  </button>
                  {saved && (
                    <button
                      type="button"
                      className={c.quiet}
                      aria-expanded={here === "remove"}
                      aria-label={copy.keys.removeThing(name)}
                      onClick={() => { setEditing(here === "remove" ? undefined : { slot, kind: "remove" }); }}
                    >
                      {copy.remove}
                    </button>
                  )}
                </div>
              </div>
              {here === "set" && <KeyForm name={name} title={saved ? copy.keys.replace(name) : copy.keys.add(name)} busy={change.busy} onSave={(v) => { send(slot, v); }} onCancel={() => { setEditing(undefined); }} />}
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
            </li>
          );
        })}
      </ul>
      <Said outcome={change.outcome} onAgain={change.again} canAgain={false} />
    </Fold>
  );
}

function KeyForm({ name, title, busy, onSave, onCancel }: { name: string; title: string; busy: boolean; onSave: (value: string) => void; onCancel: () => void }) {
  const field = useRef<SecureFieldHandle>(null);
  const [filled, setFilled] = useState(false);
  const save = () => {
    if (busy || !filled) return;
    const v = field.current?.take() ?? "";
    if (v) onSave(v);
  };
  return (
    <fieldset className={c.form}>
      <legend className={c.legend}>{title}</legend>
      <label className={c.label}>
        {copy.keys.field(name)}
        <SecureField ref={field} label={copy.keys.field(name)} onShape={(sh) => { setFilled(sh.length > 0); }} />
      </label>
      <p className={c.hint}>{copy.keys.hint}</p>
      <div className={c.buttons}>
        <button type="button" className={c.primary} aria-disabled={busy || !filled || undefined} onClick={save}>
          {copy.save}
        </button>
        <button type="button" className={c.quiet} onClick={onCancel}>
          {copy.cancel}
        </button>
      </div>
    </fieldset>
  );
}
