/**
 * The panel's Library tab (S08): Files, Memory, Skills and Notes under one search. Every list
 * has an empty state with an action in place (DESIGN rule 4).
 */
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { panel as t } from "../../copy/strings";
import { EXEC_BOT } from "../../store/selectors/activity";
import { useChatSession } from "../../services/chat";
import { setDraft } from "../../services/composer";
import { useBotMemory, useSkillRows } from "../../services/panel";
import { useUrlLayer } from "../../shell/urlLayer";
import { FilesSection } from "./FilesSection";
import { NotesSection } from "./NotesSection";
import * as s from "./panel.css";

function NoMatch({ query, onClear }: { query: string; onClear: () => void }) {
  return (
    <div className={s.empty}>
      <p className={s.emptyTitle}>{t.library.noMatch(query)}</p>
      <button type="button" className={s.small} onClick={onClear}>{t.library.clear}</button>
    </div>
  );
}

function Memory({ botId, name, query, onClear }: { botId: string; name: string; query: string; onClear: () => void }) {
  const { rows, loaded } = useBotMemory(botId);
  const sid = useChatSession(botId, undefined);
  const panel = useUrlLayer("panel");
  const q = query.trim().toLowerCase();
  const shown = q ? rows.filter((m) => m.text.toLowerCase().includes(q)) : rows;
  const id = `${botId}-memory`;
  return (
    <section className={s.group} aria-labelledby={id}>
      <h3 id={id} className={s.groupTitle}>{t.library.memory}</h3>
      {loaded && rows.length === 0 ? (
        <div className={s.empty}>
          <p className={s.emptyTitle}>{t.library.memoryEmpty(name)}</p>
          <button
            type="button"
            className={s.small}
            onClick={() => {
              if (sid) setDraft(sid, t.library.remember);
              panel.close();
            }}
          >
            {t.library.memoryAction(name)}
          </button>
        </div>
      ) : rows.length > 0 && shown.length === 0 ? (
        <NoMatch query={query} onClear={onClear} />
      ) : (
        <ul className={s.list} aria-label={t.library.memory}>
          {shown.map((m) => <li key={m.id} className={s.row}><span className={s.rowMain}>{m.text}</span></li>)}
        </ul>
      )}
    </section>
  );
}

function Skills({ query, onClear }: { query: string; onClear: () => void }) {
  const { rows, loaded } = useSkillRows();
  const exec = useChatSession(EXEC_BOT, undefined);
  const navigate = useNavigate();
  const q = query.trim().toLowerCase();
  const shown = q ? rows.filter((k) => `${k.name}\n${k.description}`.toLowerCase().includes(q)) : rows;
  return (
    <section className={s.group} aria-labelledby="library-skills">
      <h3 id="library-skills" className={s.groupTitle}>{t.library.skills}</h3>
      {loaded && rows.length === 0 ? (
        <div className={s.empty}>
          <p className={s.emptyTitle}>{t.library.skillsEmpty}</p>
          <button
            type="button"
            className={s.small}
            onClick={() => {
              if (exec) setDraft(exec, t.library.skillsAsk);
              void navigate({ to: "/team/$botId", params: { botId: EXEC_BOT } });
            }}
          >
            {t.library.skillsAction}
          </button>
        </div>
      ) : rows.length > 0 && shown.length === 0 ? (
        <NoMatch query={query} onClear={onClear} />
      ) : (
        <ul className={s.list} aria-label={t.library.skills}>
          {shown.map((k) => (
            <li key={k.name} className={s.row}>
              <span className={s.rowMain}>
                <span>{k.name}</span>
                {k.description && <span className={s.rowSub}>{k.description}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function LibraryTab({ botId, name }: { botId: string; name: string }) {
  const [query, setQuery] = useState("");
  const clear = () => { setQuery(""); };
  return (
    <>
      <input type="search" className={s.field} aria-label={t.library.search(name)} placeholder={t.library.search(name)} value={query} onChange={(e) => { setQuery(e.target.value); }} />
      <FilesSection botId={botId} name={name} query={query} onClear={clear} />
      <Memory botId={botId} name={name} query={query} onClear={clear} />
      <Skills query={query} onClear={clear} />
      <NotesSection query={query} onClear={clear} />
    </>
  );
}
