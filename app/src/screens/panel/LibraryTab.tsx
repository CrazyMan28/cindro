/**
 * The panel's Library tab (S08): Files, Memory, Skills and Notes under one search. Every list
 * has an empty state with an action in place (DESIGN rule 4).
 */
import { useState } from "react";
import { panel as t } from "../../copy/strings";
import { useChatSession } from "../../services/chat";
import { prefillDraft } from "../../services/composer";
import { useAskCindro, useBotMemory, useSkillRows } from "../../services/panel";
import { useUrlLayer } from "../../shell/urlLayer";
import { FilesSection } from "./FilesSection";
import { NotesSection } from "./NotesSection";
import { Group, Loadable, NoMatch, PanelEmpty, PanelList, PanelRow } from "./parts";
import * as s from "./panel.css";

function Memory({ botId, name, query, onClear }: { botId: string; name: string; query: string; onClear: () => void }) {
  const memory = useBotMemory(botId);
  const sid = useChatSession(botId, undefined).sid;
  const panel = useUrlLayer("panel");
  const q = query.trim().toLowerCase();
  const shown = q ? memory.rows.filter((m) => m.text.toLowerCase().includes(q)) : memory.rows;
  return (
    <Group id={`${botId}-memory`} title={t.library.memory}>
      <Loadable read={memory} what={t.library.memoryWhat}>
        {memory.loaded && memory.rows.length === 0 ? (
          <PanelEmpty
            title={t.library.memoryEmpty(name)}
            action={{
              label: t.library.memoryAction(name),
              disabled: !sid,
              onClick: () => {
                if (sid) prefillDraft(sid, t.library.remember);
                panel.close();
              },
            }}
          />
        ) : memory.rows.length > 0 && shown.length === 0 ? (
          <NoMatch query={query} onClear={onClear} />
        ) : (
          <PanelList label={t.library.memory}>
            {shown.map((m, i) => <PanelRow key={m.id} i={i}><span className={s.rowMain}>{m.text}</span></PanelRow>)}
          </PanelList>
        )}
      </Loadable>
    </Group>
  );
}

function Skills({ query, onClear }: { query: string; onClear: () => void }) {
  const skills = useSkillRows();
  const panel = useUrlLayer("panel");
  const askCindro = useAskCindro(panel.value !== undefined);
  const q = query.trim().toLowerCase();
  const shown = q ? skills.rows.filter((k) => `${k.name}\n${k.description}`.toLowerCase().includes(q)) : skills.rows;
  return (
    <Group id="library-skills" title={t.library.skills}>
      <Loadable read={skills} what={t.library.skillsWhat}>
        {skills.loaded && skills.rows.length === 0 ? (
          <PanelEmpty title={t.library.skillsEmpty} action={{ label: t.library.skillsAction, disabled: !askCindro.ready, onClick: () => { askCindro.ask(t.library.skillsAsk); } }} />
        ) : skills.rows.length > 0 && shown.length === 0 ? (
          <NoMatch query={query} onClear={onClear} />
        ) : (
          <PanelList label={t.library.skills}>
            {shown.map((k, i) => (
              <PanelRow key={k.name} i={i}>
                <span className={s.rowMain}>
                  <span>{k.name}</span>
                  {k.description && <span className={s.rowSub}>{k.description}</span>}
                </span>
              </PanelRow>
            ))}
          </PanelList>
        )}
      </Loadable>
    </Group>
  );
}

export function LibraryTab({ botId, name }: { botId: string; name: string }) {
  const [query, setQuery] = useState("");
  const clear = () => { setQuery(""); };
  const panel = useUrlLayer("panel");
  const askCindro = useAskCindro(panel.value !== undefined);
  return (
    <>
      <input type="search" className={s.field} aria-label={t.library.search(name)} placeholder={t.library.search(name)} value={query} onChange={(e) => { setQuery(e.target.value); }} />
      <FilesSection botId={botId} name={name} query={query} onClear={clear} askCindro={askCindro} />
      <Memory botId={botId} name={name} query={query} onClear={clear} />
      <Skills query={query} onClear={clear} />
      <NotesSection query={query} onClear={clear} />
    </>
  );
}
