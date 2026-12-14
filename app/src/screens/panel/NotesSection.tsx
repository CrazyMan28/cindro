/**
 * The Library's Notes (S08): one list every bot and app shares (`notes.*`). A save shows at
 * once and goes back with Core's words if refused; a remove waits six seconds for Undo.
 */
import { useEffect, useRef, useState } from "react";
import { panel as t } from "../../copy/strings";
import type { Note } from "../../protocol/contractA/methods/panel";
import { useNoteActions, useNotes } from "../../services/panel";
import * as s from "./panel.css";

interface Draft {
  id?: string;
  title: string;
  body: string;
}

function Editor({ draft, onSave, onCancel }: { draft: Draft; onSave: (d: Draft) => void; onCancel: () => void }) {
  const [title, setTitle] = useState(draft.title);
  const [body, setBody] = useState(draft.body);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => { first.current?.focus(); }, []);
  return (
    <form
      className={s.group}
      onSubmit={(e) => {
        e.preventDefault();
        if (title.trim()) onSave({ ...(draft.id ? { id: draft.id } : {}), title: title.trim(), body });
      }}
    >
      <input ref={first} className={s.field} aria-label={t.library.title} placeholder={t.library.title} value={title} onChange={(e) => { setTitle(e.target.value); }} />
      <textarea className={s.area} aria-label={t.library.note} placeholder={t.library.note} rows={3} value={body} onChange={(e) => { setBody(e.target.value); }} />
      <div className={s.formRow}>
        <button type="button" className={s.small} onClick={onCancel}>{t.library.cancel}</button>
        <button type="submit" className={s.primary} disabled={!title.trim()}>{t.library.save}</button>
      </div>
    </form>
  );
}

export function NotesSection({ query, onClear }: { query: string; onClear: () => void }) {
  const { rows, loaded } = useNotes();
  const { save, remove } = useNoteActions();
  const [draft, setDraft] = useState<Draft | undefined>(undefined);
  const q = query.trim().toLowerCase();
  const shown = q ? rows.filter((n) => `${n.title}\n${n.body}`.toLowerCase().includes(q)) : rows;
  const edit = (n: Note) => { setDraft({ id: n.id, title: n.title, body: n.body }); };
  return (
    <section className={s.group} aria-labelledby="library-notes">
      <h3 id="library-notes" className={s.groupTitle}>{t.library.notes}</h3>
      {draft ? (
        <Editor
          key={draft.id ?? "new"}
          draft={draft}
          onCancel={() => { setDraft(undefined); }}
          onSave={(d) => {
            save(d);
            setDraft(undefined);
          }}
        />
      ) : (
        <div className={s.formRow}>
          <button type="button" className={s.small} onClick={() => { setDraft({ title: "", body: "" }); }}>{t.library.addNote}</button>
        </div>
      )}
      {loaded && rows.length === 0 && <p className={s.quiet}>{t.library.notesEmpty}</p>}
      {rows.length > 0 && shown.length === 0 && (
        <div className={s.empty}>
          <p className={s.emptyTitle}>{t.library.noMatch(query)}</p>
          <button type="button" className={s.small} onClick={onClear}>{t.library.clear}</button>
        </div>
      )}
      {shown.length > 0 && (
        <ul className={s.list} aria-label={t.library.notes}>
          {shown.filter((n) => n.id !== draft?.id).map((n) => (
            <li key={n.id} className={s.row}>
              <span className={s.rowMain}>
                <span className={s.noteTitle}>{n.title}</span>
                {n.body && <span className={s.noteBody}>{n.body}</span>}
              </span>
              <button type="button" className={s.iconOnly} aria-label={t.library.edit(n.title)} onClick={() => { edit(n); }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M4 20h4L19 9l-4-4L4 16z" />
                </svg>
              </button>
              <button type="button" className={s.iconOnly} aria-label={t.library.remove(n.title)} onClick={() => { remove(n); }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12" />
                </svg>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
