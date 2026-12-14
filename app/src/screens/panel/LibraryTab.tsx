/**
 * The panel's Library tab (S08): Files, Memory, Skills, / commands and Notes under one search.
 * Every list has an empty state with an action in place (DESIGN rule 4). P08 made memory, skills
 * and / commands workable in place (`library/`).
 */
import { useState } from "react";
import { panel as t } from "../../copy/strings";
import { FilesSection } from "./FilesSection";
import { CommandsSection } from "./library/CommandsSection";
import { MemorySection } from "./library/MemorySection";
import { SkillsSection } from "./library/SkillsSection";
import { NotesSection } from "./NotesSection";
import * as s from "./panel.css";

export function LibraryTab({ botId, name }: { botId: string; name: string }) {
  const [query, setQuery] = useState("");
  const clear = () => { setQuery(""); };
  return (
    <>
      <input type="search" className={s.field} aria-label={t.library.search(name)} placeholder={t.library.search(name)} value={query} onChange={(e) => { setQuery(e.target.value); }} />
      <FilesSection botId={botId} name={name} query={query} onClear={clear} />
      <MemorySection botId={botId} name={name} query={query} onClear={clear} />
      <SkillsSection botId={botId} query={query} onClear={clear} />
      <CommandsSection query={query} onClear={clear} />
      <NotesSection query={query} onClear={clear} />
    </>
  );
}
