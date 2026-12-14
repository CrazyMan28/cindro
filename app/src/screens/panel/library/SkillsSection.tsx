/**
 * P08: skills in a bot's Library. Every bot shares them (Core has no per-bot skills). A skill
 * opens as a page drawn from its Markdown; Edit shows the changes line by line before it is saved,
 * and Undo saves the old wording back (Core keeps no history). Keep stops Cindro tidying it away;
 * Tidied away lists the ones it did, with Bring back. Delete can't be undone, so it says so.
 */
import { useNavigate } from "@tanstack/react-router";
import { AnimatePresence, motion as m } from "motion/react";
import { useId, useState } from "react";
import { memoryWords as w, panel as p } from "../../../copy/strings";
import { motion } from "../../../design/motion";
import type { SkillRow } from "../../../protocol/contractA/methods/composer";
import type { SkillPage } from "../../../protocol/contractA/methods/memory";
import { useChatSession } from "../../../services/chat";
import { setDraft, useSendMessage } from "../../../services/composer";
import { foldSame, lineDiff, useArchivedSkills, useSkillActions, useSkillNow, useSkillPage, useSkills } from "../../../services/skills";
import { EXEC_BOT } from "../../../store/selectors/activity";
import { Markdown } from "../../../ui/Markdown";
import * as ui from "../../../ui/ui.css";
import { matches } from "../libraryQuery";
import * as s from "../panel.css";
import * as l from "./library.css";
import { Chevron, Unfold } from "./marks";

/** A page longer than this many lines opens folded, with Show all. */
const FOLD_LINES = 16;

function Changes({ before, after }: { before: string; after: string }) {
  const diff = lineDiff(before, after);
  if (diff.every((d) => d.op === "same")) return <p className={l.meta}>{w.noChanges}</p>;
  return (
    <ul className={l.diff} aria-label={w.changes}>
      {foldSame(diff).map((d, i) => d.op === "fold" ? (
        <li key={`${String(i)}-fold`} className={l.diffFold}>{w.sameLines(d.count)}</li>
      ) : (
        <li key={`${String(i)}-${d.op}`} className={l.diffLine} data-change={d.op}>
          <span className={l.sign} aria-hidden="true">{d.op === "add" ? "+" : d.op === "del" ? "−" : " "}</span>
          <span>{d.text}</span>
        </li>
      ))}
    </ul>
  );
}

function EditSkill({ skill, page, onDone }: { skill: string; page: SkillPage; onDone: () => void }) {
  const { body, frontmatter: { description, tags, group } } = page;
  const [text, setText] = useState(body);
  const [what, setWhat] = useState(description);
  const [showing, setShowing] = useState(false);
  const act = useSkillActions();
  return (
    <form
      className={l.openCard}
      onSubmit={(e) => {
        e.preventDefault();
        if (act.busy) return;
        const before = { name: skill, group, description, tags, body };
        void act.save({ ...before, description: what, body: text }, before).then((ok) => { if (ok) onDone(); });
      }}
    >
      {page.extra && <p className={l.warn}>{w.dropsSettings}</p>}
      {page.copies && <p className={l.warn}>{w.makesCopy}</p>}
      <label className={l.fieldLabel}>
        <span>{w.whatItDoes}</span>
        <input className={s.field} value={what} onChange={(e) => { setWhat(e.target.value); }} />
      </label>
      <label className={l.fieldLabel}>
        <span>{w.skillField}</span>
        <textarea className={`${s.area} ${l.mono}`} rows={8} value={text} onChange={(e) => { setText(e.target.value); setShowing(false); }} />
      </label>
      {showing && <Changes before={body} after={text} />}
      {act.error && <p className={l.refusal} role="alert">{act.error}</p>}
      <div className={s.formRow}>
        <button type="button" className={s.small} onClick={onDone}>{w.cancel}</button>
        <button type="button" className={s.small} aria-pressed={showing} onClick={() => { setShowing((v) => !v); }}>{w.seeChanges}</button>
        <button type="submit" className={s.primary} aria-disabled={act.busy}>{w.save}</button>
      </div>
    </form>
  );
}

/** About two lines of the side slot; longer words end at a word with "…". */
const CLIP = 80;
const clip = (text: string) => (text.length <= CLIP ? text : `${text.slice(0, text.lastIndexOf(" ", CLIP) > 40 ? text.lastIndexOf(" ", CLIP) : CLIP).trimEnd()}…`);

const long = (body: string) => body.split("\n").length > FOLD_LINES;

function OpenSkill({ k, botId }: { k: SkillRow; botId: string }) {
  const { page, error, retry } = useSkillPage(k.name, true);
  const [mode, setMode] = useState<"view" | "edit" | "delete">("view");
  const act = useSkillActions();
  const sid = useChatSession(botId, undefined);
  const send = useSendMessage(sid, -1, false);
  const runNow = useSkillNow(send);
  const keepId = useId();
  const [all, setAll] = useState(false);
  if (error) {
    return (
      <div className={l.openCard}>
        <p className={l.refusal} role="alert">{error}</p>
        <div className={l.actions}>
          <button type="button" className={s.small} onClick={retry}>{w.tryAgain}</button>
        </div>
      </div>
    );
  }
  if (!page) return <div className={l.openCard}><p className={l.meta}>{w.loading}</p></div>;
  if (mode === "edit") return <EditSkill skill={k.name} page={page} onDone={() => { setMode("view"); }} />;
  return (
    <div className={l.openCard}>
      <Markdown source={page.body} label={k.name} folded={long(page.body) ? !all : undefined} />
      {long(page.body) && !all && (
        <div className={l.actions}>
          <button type="button" className={l.disclosure} onClick={() => { setAll(true); }}>{w.showAll}</button>
        </div>
      )}
      {!k.cli && (<>
      <span className={ui.toggleRow}>
        <button
          type="button"
          role="switch"
          aria-checked={k.pinned}
          aria-labelledby={keepId}
          aria-describedby={`${keepId}-hint`}
          className={ui.toggle}
          data-state={k.pinned ? "on" : "off"}
          onClick={() => { void act.keep(k.name, !k.pinned); }}
        />
        <span id={keepId} className={ui.toggleLabel}>{w.keep}</span>
      </span>
      <p id={`${keepId}-hint`} className={l.hint}>{w.keepHint}</p>
      </>)}
      <div className={l.actions}>
        <button type="button" className={s.primary} onClick={() => { runNow(k.name); }}>{w.useNow}</button>
        <button type="button" className={s.small} onClick={() => { setMode("edit"); }}>{w.edit}</button>
      </div>
      {mode !== "delete" && (
        <div className={l.footer}>
          <span />
          <button type="button" className={l.dangerQuiet} aria-label={w.delete} onClick={() => { setMode("delete"); }}>{w.deleteMore}</button>
        </div>
      )}
      {mode === "delete" && (
        <div className={l.confirm} role="group" aria-label={w.delete}>
          <p className={l.confirmText}>{w.deleteConfirm(k.name)}</p>
          <div className={s.formRow}>
            <button type="button" className={s.small} onClick={() => { setMode("view"); }}>{w.cancel}</button>
            <button type="button" className={l.danger} aria-disabled={act.busy} onClick={() => { if (!act.busy) void act.remove(k.name); }}>{w.deleteDo}</button>
          </div>
        </div>
      )}
      {act.error && <p className={l.refusal} role="alert">{act.error}</p>}
    </div>
  );
}

function NewSkill({ active, onDone }: { active: readonly SkillRow[]; onDone: () => void }) {
  // A tidied-away skill keeps its folder: its name is taken too.
  const archived = useArchivedSkills(true);
  const taken = [...active, ...archived.rows].map((k) => k.name);
  const [name, setName] = useState("");
  const [what, setWhat] = useState("");
  const [body, setBody] = useState("");
  const act = useSkillActions();
  return (
    <form
      className={l.openCard}
      onSubmit={(e) => {
        e.preventDefault();
        if (act.busy || !name.trim()) return;
        void act.create({ name, description: what.trim(), body }, taken).then((ok) => { if (ok) onDone(); });
      }}
    >
      <label className={l.fieldLabel}>
        <span>{w.name}</span>
        <input className={s.field} value={name} autoFocus onChange={(e) => { setName(e.target.value); act.clear(); }} />
      </label>
      <label className={l.fieldLabel}>
        <span>{w.whatItDoes}</span>
        <input className={s.field} value={what} onChange={(e) => { setWhat(e.target.value); }} />
      </label>
      <label className={l.fieldLabel}>
        <span>{w.skillField}</span>
        <textarea className={`${s.area} ${l.mono}`} rows={6} value={body} onChange={(e) => { setBody(e.target.value); }} />
      </label>
      {act.error && <p className={l.refusal} role="alert">{act.error}</p>}
      <div className={s.formRow}>
        <button type="button" className={s.small} onClick={onDone}>{w.cancel}</button>
        <button type="submit" className={s.primary} aria-disabled={act.busy || !name.trim()}>{w.create}</button>
      </div>
    </form>
  );
}

/** A quiet disclosure, there only when Cindro has tidied something away. */
function Tidied() {
  const [open, setOpen] = useState(false);
  const { rows } = useArchivedSkills(true);
  const act = useSkillActions();
  if (rows.length === 0 && !act.error) return null;
  return (
    <div className={s.group}>
      <div className={l.actions}>
        <button type="button" className={l.disclosure} aria-expanded={open} onClick={() => { setOpen((o) => !o); }}>
          <Chevron />
          {w.tidied}
        </button>
      </div>
      {open && (rows.length === 0 ? <p className={l.meta}>{w.tidiedEmpty}</p> : (
        <ul className={s.list} aria-label={w.tidied}>
          {rows.map((k) => (
            <li key={k.name} className={s.row}>
              <span className={s.rowMain}>
                <span>{k.name}</span>
                {k.description && <span className={s.rowSub}>{k.description}</span>}
              </span>
              <button type="button" className={s.small} aria-label={w.bringBack(k.name)} onClick={() => { void act.bringBack(k.name); }}>{w.bringBackShort}</button>
            </li>
          ))}
        </ul>
      ))}
      {act.error && <p className={l.refusal} role="alert">{act.error}</p>}
    </div>
  );
}

/** `query` is the Library's search, already trimmed and lower-cased; a search with no hit hides the list. */
export function SkillsSection({ botId, query }: { botId: string; query: string }) {
  const { rows, loaded } = useSkills();
  const [open, setOpen] = useState<string | undefined>(undefined);
  const [adding, setAdding] = useState(false);
  const exec = useChatSession(EXEC_BOT, undefined);
  const navigate = useNavigate();
  const headId = useId();
  const shown = rows.filter((k) => matches(query, k.name, k.description));
  if (query && shown.length === 0 && !adding) return null;
  const newButton = <button type="button" className={s.small} onClick={() => { setAdding(true); }}>{w.newSkill}</button>;
  return (
    <section className={s.group} aria-labelledby={headId}>
      <h3 id={headId} className={s.groupTitle}>{p.library.skills}</h3>
      {loaded && rows.length > 0 && <p className={l.hint}>{w.shared}</p>}
      {loaded && rows.length === 0 ? (
        <div className={s.empty}>
          <p className={s.emptyTitle}>{p.library.skillsEmpty}</p>
          <div className={l.actions}>
            {!adding && newButton}
            <button
              type="button"
              className={s.small}
              onClick={() => {
                if (exec) setDraft(exec, p.library.skillsAsk);
                void navigate({ to: "/team/$botId", params: { botId: EXEC_BOT } });
              }}
            >
              {p.library.skillsAction}
            </button>
          </div>
        </div>
      ) : (
        <ul className={s.list} aria-label={p.library.skills}>
          {shown.map((k) => (
            <li key={k.name}>
              <div className={l.row}>
                <button type="button" className={s.rowButton} aria-expanded={open === k.name} onClick={() => { setOpen(open === k.name ? undefined : k.name); }}>
                  <span className={s.rowMain}>
                    <span>{k.name}</span>
                    {k.description && <span className={`${s.rowSub} ${l.clamp}`}>{clip(k.description)}</span>}
                    <span className={l.hint}>{[k.use_count > 0 ? w.used(k.use_count) : w.neverUsed, ...(k.pinned ? [w.kept] : [])].join(" · ")}</span>
                  </span>
                </button>
              </div>
              <AnimatePresence initial={false}>
                {open === k.name && (
                  <m.div key="open" className={l.reveal} initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={motion.card}>
                    <OpenSkill k={k} botId={botId} />
                  </m.div>
                )}
              </AnimatePresence>
            </li>
          ))}
        </ul>
      )}
      <Unfold open={adding}><NewSkill active={rows} onDone={() => { setAdding(false); }} /></Unfold>
      {!adding && loaded && rows.length > 0 && <div className={l.actions}>{newButton}</div>}
      {loaded && <Tidied />}
    </section>
  );
}
