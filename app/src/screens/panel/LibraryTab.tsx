/**
 * The panel's Library tab (S08): Files, Memory, Skills, / commands and Notes under one search.
 * Every list has an empty state with an action in place (DESIGN rule 4). P08 made memory, skills
 * and / commands workable in place (`library/`). While searching, a list with no hit steps aside
 * and the tab says once when nothing anywhere matches.
 */
import { useState } from "react";
import { panel as t } from "../../copy/strings";
import { useMemoryRows } from "../../services/memory";
import { useNotes } from "../../services/panel";
import { useFiles } from "../../services/panel";
import { useCommands, useSkills } from "../../services/skills";
import { FilesSection } from "./FilesSection";
import { CommandsSection } from "./library/CommandsSection";
import { MemorySection } from "./library/MemorySection";
import { SkillsSection } from "./library/SkillsSection";
import { matches, searchWords } from "./libraryQuery";
import { NotesSection } from "./NotesSection";
import * as s from "./panel.css";

export function LibraryTab({ botId, name }: { botId: string; name: string }) {
  const [query, setQuery] = useState("");
  const clear = () => { setQuery(""); };
  const files = useFiles(botId);
  const memory = useMemoryRows(botId, query);
  const skills = useSkills();
  const commands = useCommands();
  const notes = useNotes();
  const q = searchWords(query);
  const hits =
    files.entries.filter((e) => matches(q, e.name)).length +
    memory.rows.length +
    skills.rows.filter((k) => matches(q, k.name, k.description)).length +
    commands.rows.filter((c) => matches(q, c.name, c.description)).length +
    notes.rows.filter((n) => matches(q, n.title, n.body)).length;
  const nothing = q !== "" && hits === 0 && !memory.searching;
  return (
    <>
      <input type="search" className={s.field} aria-label={t.library.search(name)} placeholder={t.library.search(name)} value={query} onChange={(e) => { setQuery(e.target.value); }} />
      {nothing && (
        <div className={s.empty}>
          <p className={s.emptyTitle}>{t.library.noMatch(name, query.trim())}</p>
          <button type="button" className={s.small} onClick={clear}>{t.library.clear}</button>
        </div>
      )}
      {/* Kept mounted while nothing matches (each steps aside), so an open card stays open. */}
      <FilesSection f={files} name={name} query={q} />
      <MemorySection botId={botId} name={name} query={q} m={memory} />
      <SkillsSection botId={botId} query={q} />
      <CommandsSection query={q} />
      <NotesSection query={q} />
    </>
  );
}
