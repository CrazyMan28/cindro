/**
 * P08: / commands of your own in a bot's Library. Only prompt commands are made here (a tool or
 * a shell command is made by asking Cindro). Core can't read a command's words back, so Remove
 * says they are gone for good. A command's target is never shown.
 */
import { useId, useState } from "react";
import { memoryWords as w, panel as p } from "../../../copy/strings";
import { useCommandActions, useCommands } from "../../../services/skills";
import * as s from "../panel.css";
import * as l from "./library.css";

function AddCommand({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState("");
  const [what, setWhat] = useState("");
  const [body, setBody] = useState("");
  const act = useCommandActions();
  const hintId = useId();
  return (
    <form
      className={l.openCard}
      onSubmit={(e) => {
        e.preventDefault();
        if (act.busy || !name.trim() || !body.trim()) return;
        void act.create({ name, description: what, body }).then((ok) => { if (ok) onDone(); });
      }}
    >
      <input className={s.field} aria-label={w.name} placeholder={w.name} value={name} ref={(el) => { el?.focus(); }} onChange={(e) => { setName(e.target.value); act.clear(); }} />
      <input className={s.field} aria-label={w.whatItDoes} placeholder={w.whatItDoes} value={what} onChange={(e) => { setWhat(e.target.value); }} />
      <textarea className={s.area} aria-label={w.whatToSend} aria-describedby={hintId} placeholder={w.whatToSend} rows={3} value={body} onChange={(e) => { setBody(e.target.value); }} />
      <p id={hintId} className={l.hint}>{w.whatToSendHint}</p>
      {act.error && <p className={l.refusal} role="alert">{act.error}</p>}
      <div className={s.formRow}>
        <button type="button" className={s.small} onClick={onDone}>{w.cancel}</button>
        <button type="submit" className={s.primary} aria-disabled={act.busy || !name.trim() || !body.trim()}>{w.create}</button>
      </div>
    </form>
  );
}

export function CommandsSection({ query, onClear }: { query: string; onClear: () => void }) {
  const { rows, loaded } = useCommands();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<string | undefined>(undefined);
  const act = useCommandActions();
  const headId = useId();
  const q = query.trim().toLowerCase();
  const shown = q ? rows.filter((c) => `${c.name}\n${c.description}`.toLowerCase().includes(q)) : rows;
  const addButton = <button type="button" className={s.small} onClick={() => { setAdding(true); }}>{w.addCommand}</button>;
  return (
    <section className={s.group} aria-labelledby={headId}>
      <h3 id={headId} className={s.groupTitle}>{w.commands}</h3>
      {adding && <AddCommand onDone={() => { setAdding(false); }} />}
      {loaded && rows.length === 0 ? (
        <div className={s.empty}>
          <p className={s.emptyTitle}>{w.commandsEmpty}</p>
          {!adding && addButton}
        </div>
      ) : rows.length > 0 && shown.length === 0 ? (
        <div className={s.empty}>
          <p className={s.emptyTitle}>{p.library.noMatch(query)}</p>
          <button type="button" className={s.small} onClick={onClear}>{p.library.clear}</button>
        </div>
      ) : (
        <ul className={s.list} aria-label={w.commands}>
          {shown.map((c) => (
            <li key={c.name}>
              <div className={s.row}>
                <span className={s.rowMain}>
                  <span className={l.mono}>{w.slash(c.name)}</span>
                  {c.description && <span className={s.rowSub}>{c.description}</span>}
                </span>
                <button type="button" className={s.small} aria-label={w.removeCommand(c.name)} onClick={() => { setRemoving(c.name); }}>{w.removeDo}</button>
              </div>
              {removing === c.name && (
                <div className={l.confirm} role="group" aria-label={w.removeCommand(c.name)}>
                  <p className={l.confirmText}>{w.removeConfirm(c.name)}</p>
                  {act.error && <p className={l.refusal} role="alert">{act.error}</p>}
                  <div className={s.formRow}>
                    <button type="button" className={s.small} onClick={() => { setRemoving(undefined); }}>{w.cancel}</button>
                    <button
                      type="button"
                      className={l.danger}
                      aria-disabled={act.busy}
                      onClick={() => { if (!act.busy) void act.remove(c.name).then((ok) => { if (ok) setRemoving(undefined); }); }}
                    >
                      {w.removeDo}
                    </button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {loaded && rows.length > 0 && !adding && <div className={l.actions}>{addButton}</div>}
    </section>
  );
}
