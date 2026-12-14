/**
 * The Library's Notes (S08): one list every bot and app shares (`notes.*`). A save shows at
 * once with Undo; if Core refuses, the note goes and the editor opens again with what was typed.
 * A remove waits six seconds for Undo. Core keeps no note without words in it, so Save waits for
 * both a title and the note.
 */
import { useEffect, useRef, useState } from "react";
import { panel as t } from "../../copy/strings";
import { isPending, type NoteDraft, useNoteActions, useNoteDraft, useNotes } from "../../services/panel";
import { Group, Loadable, NoMatch, PanelEmpty, PanelList, PanelRow } from "./parts";
import * as s from "./panel.css";

function Editor({ draft, onSave, onCancel }: { draft: NoteDraft; onSave: (d: NoteDraft) => void; onCancel: () => void }) {
  const [title, setTitle] = useState(draft.title);
  const [body, setBody] = useState(draft.body);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => { first.current?.focus(); }, []);
  const ready = title.trim() !== "" && body.trim() !== "";
  return (
    <form
      className={s.group}
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) onSave({ ...(draft.id ? { id: draft.id } : {}), title: title.trim(), body });
      }}
    >
      <input ref={first} className={s.field} aria-label={t.library.title} placeholder={t.library.title} value={title} onChange={(e) => { setTitle(e.target.value); }} />
      <textarea className={s.area} aria-label={t.library.note} placeholder={t.library.note} rows={3} value={body} onChange={(e) => { setBody(e.target.value); }} />
      {title.trim() !== "" && body.trim() === "" && <p className={s.quiet}>{t.library.needsBody}</p>}
      <div className={s.formRow}>
        <button type="button" className={s.small} onClick={onCancel}>{t.library.cancel}</button>
        <button type="submit" className={s.primary} disabled={!ready}>{t.library.save}</button>
      </div>
    </form>
  );
}

export function NotesSection({ query, onClear }: { query: string; onClear: () => void }) {
  const notes = useNotes();
  const { save, remove } = useNoteActions();
  const [draft, setDraft] = useNoteDraft();
  const q = query.trim().toLowerCase();
  const shown = q ? notes.rows.filter((n) => `${n.title}\n${n.body}`.toLowerCase().includes(q)) : notes.rows;
  const add = () => { setDraft({ title: "", body: "" }); };
  return (
    <Group
      id="library-notes"
      title={t.library.notes}
      action={!draft && notes.rows.length > 0 && <button type="button" className={s.quietAction} onClick={add}>{t.library.addNote}</button>}
    >
      {draft && (
        <Editor
          key={draft.id ?? "new"}
          draft={draft}
          onCancel={() => { setDraft(undefined); }}
          onSave={(d) => {
            setDraft(undefined);
            save(d);
          }}
        />
      )}
      <Loadable read={notes} what={t.library.notesWhat}>
        {notes.loaded && notes.rows.length === 0 ? (
          !draft && <PanelEmpty title={t.library.notesEmpty} body={t.library.notesEmptyBody} action={{ label: t.library.addNote, onClick: add }} />
        ) : notes.rows.length > 0 && shown.length === 0 ? (
          <NoMatch query={query} onClear={onClear} />
        ) : (
          <PanelList label={t.library.notes}>
            {shown.filter((n) => n.id !== draft?.id).map((n, i) => {
              const waiting = isPending(n.id);
              return (
                <PanelRow key={n.id} i={i}>
                  <span className={s.rowMain}>
                    <span className={s.noteTitle}>{n.title}</span>
                    {n.body && <span className={s.noteBody}>{n.body}</span>}
                  </span>
                  <button type="button" className={s.iconOnly} aria-label={t.library.edit(n.title)} disabled={waiting} onClick={() => { setDraft({ id: n.id, title: n.title, body: n.body }); }}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M4 20h4L19 9l-4-4L4 16z" />
                    </svg>
                  </button>
                  <button type="button" className={s.iconOnly} aria-label={t.library.remove(n.title)} disabled={waiting} onClick={() => { remove(n); }}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                      <path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12" />
                    </svg>
                  </button>
                </PanelRow>
              );
            })}
          </PanelList>
        )}
      </Loadable>
    </Group>
  );
}
