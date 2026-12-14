/**
 * P08: a bot's memories in its Library. A row opens in place: Fix wording (an edit), It's changed
 * (the old wording stays as an earlier version), Earlier versions, Keep it on top, Share with
 * every bot, and Forget for good, which can't be undone and so says exactly what goes. Simple shows
 * no ids, kinds or layers.
 */
import { AnimatePresence, motion as mo } from "motion/react";
import { useId, useState } from "react";
import { memoryWords as w, panel as p } from "../../../copy/strings";
import type { MemoryRow } from "../../../protocol/contractA/methods/panel";
import { useShownAt } from "../../../services/panel";
import { agoPhrase, useAddMemory, useForgetMemory, useMemoryFlags, type MemoryRowsView, useRevisions, useRewordMemory } from "../../../services/memory";
import { motion } from "../../../design/motion";
import * as ui from "../../../ui/ui.css";
import * as s from "../panel.css";
import * as l from "./library.css";
import { Chevron, Pin, Unfold } from "./marks";

function Reword({ m, kind, onDone }: { m: MemoryRow; kind: "edit" | "supersede"; onDone: () => void }) {
  const [text, setText] = useState(kind === "edit" ? m.text : "");
  const { busy, error, save } = useRewordMemory(kind);
  return (
    <form
      className={l.openCard}
      onSubmit={(e) => {
        e.preventDefault();
        if (busy) return;
        void save(m.id, text, m.text).then((ok) => { if (ok) onDone(); });
      }}
    >
      <textarea
        className={s.area}
        aria-label={kind === "edit" ? w.memoryField : w.trueNow}
        placeholder={kind === "edit" ? w.memoryField : w.trueNow}
        rows={3}
        value={text}
        // The form opens because the person asked for it, so it takes the focus.
        autoFocus
        onChange={(e) => { setText(e.target.value); }}
      />
      {error && <p className={l.refusal} role="alert">{error}</p>}
      <div className={s.formRow}>
        <button type="button" className={s.small} onClick={onDone}>{w.cancel}</button>
        <button type="submit" className={s.primary} aria-disabled={busy || !text.trim()}>{w.save}</button>
      </div>
    </form>
  );
}

function Versions({ id }: { id: string }) {
  const { rows, loaded } = useRevisions(id, true);
  const now = useShownAt();
  if (!loaded) return <p className={l.meta}>{w.loading}</p>;
  if (rows.length === 0) return <p className={l.meta}>{w.noEarlier}</p>;
  return (
    <ul className={l.versions} aria-label={w.earlier}>
      {rows.map((r, i) => (
        <li key={`${String(r.at)}-${String(i)}`} className={l.version}>
          <span>{r.text}</span>
          <span className={l.hint}>
            {r.at > 0 ? agoPhrase(r.at, now) : ""}
            {r.at > 0 ? " · " : ""}
            {r.kind === "superseded" ? w.wasReplaced : (r.by ? (w.by[r.by] ?? w.byBot) : w.byBot)}
          </span>
        </li>
      ))}
    </ul>
  );
}

type Mode = "view" | "edit" | "supersede" | "forget";

function OpenMemory({ m }: { m: MemoryRow }) {
  const [mode, setMode] = useState<Mode>("view");
  const [versions, setVersions] = useState(false);
  const flag = useMemoryFlags();
  // The switch moves under the finger, and stays: on success the cache is patched to the same.
  // A refusal drops the guess, and the cache, read back from Core, shows where it really is.
  const [over, setOver] = useState<{ pinned?: boolean | undefined; shared?: boolean | undefined }>({});
  const pinned = over.pinned ?? m.pinned;
  const shared = over.shared ?? m.shared;
  const toggle = (f: "pinned" | "shared", on: boolean) => {
    setOver((o) => ({ ...o, [f]: on }));
    void flag(m, f, on).then((ok) => {
      if (!ok) setOver((o) => ({ ...o, [f]: undefined }));
    });
  };
  const forget = useForgetMemory();
  const shareId = useId();
  const pinId = useId();
  const now = useShownAt();
  if (mode === "edit" || mode === "supersede") return <Reword m={m} kind={mode} onDone={() => { setMode("view"); }} />;
  return (
    <div className={l.openCard}>
      {m.updated > 0 && <p className={l.meta}>{w.saved(agoPhrase(m.updated, now))}</p>}
      <div className={l.actions}>
        <button type="button" className={s.small} onClick={() => { setMode("edit"); }}>{w.fixWording}</button>
        <button type="button" className={s.small} onClick={() => { setMode("supersede"); }}>{w.changed}</button>
      </div>
      <span className={ui.toggleRow}>
        <button
          type="button"
          role="switch"
          aria-checked={pinned}
          aria-labelledby={pinId}
          className={ui.toggle}
          data-state={pinned ? "on" : "off"}
          onClick={() => { toggle("pinned", !pinned); }}
        />
        <span id={pinId} className={ui.toggleLabel}>{w.keepOnTop}</span>
      </span>
      <span className={ui.toggleRow}>
        <button
          type="button"
          role="switch"
          aria-checked={shared}
          aria-labelledby={shareId}
          className={ui.toggle}
          data-state={shared ? "on" : "off"}
          onClick={() => { toggle("shared", !shared); }}
        />
        <span id={shareId} className={ui.toggleLabel}>{w.share}</span>
      </span>
      {mode === "forget" ? (
        <div className={l.confirm} role="group" aria-label={w.forget}>
          <p className={l.confirmText}>{w.forgetConfirm(m.text)}</p>
          {forget.error && <p className={l.refusal} role="alert">{forget.error}</p>}
          <div className={s.formRow}>
            <button type="button" className={s.small} onClick={() => { setMode("view"); }}>{w.cancel}</button>
            <button type="button" className={l.danger} aria-disabled={forget.busy} onClick={() => { if (!forget.busy) void forget.forget(m.id); }}>{w.forgetDo}</button>
          </div>
        </div>
      ) : (
        <>
          <div className={l.footer}>
            <button type="button" className={l.disclosure} aria-expanded={versions} onClick={() => { setVersions((v) => !v); }}>
              <Chevron />
              {w.earlier}
            </button>
            <button type="button" className={l.dangerQuiet} aria-label={w.forget} onClick={() => { setMode("forget"); }}>{w.forgetMore}</button>
          </div>
          <AnimatePresence initial={false}>
            {versions && (
              <mo.div key="versions" className={l.reveal} initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={motion.card}>
                <Versions id={m.id} />
              </mo.div>
            )}
          </AnimatePresence>
        </>
      )}
    </div>
  );
}

function AddMemory({ botId, onDone }: { botId: string; onDone: () => void }) {
  const [text, setText] = useState("");
  const { busy, error, add } = useAddMemory(botId);
  return (
    <form
      className={l.openCard}
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) void add(text).then((ok) => { if (ok) onDone(); });
      }}
    >
      <textarea className={s.area} aria-label={w.whatToRemember} placeholder={w.whatToRemember} rows={2} value={text} autoFocus onChange={(e) => { setText(e.target.value); }} />
      {error && <p className={l.refusal} role="alert">{error}</p>}
      <div className={s.formRow}>
        <button type="button" className={s.small} onClick={onDone}>{w.cancel}</button>
        <button type="submit" className={s.primary} aria-disabled={busy || !text.trim()}>{w.remember}</button>
      </div>
    </form>
  );
}

/**
 * `query` is the Library's search, already trimmed and lower-cased, and `m` its memory rows
 * (read once by the tab); a search with no hit hides the list.
 */
export function MemorySection({ botId, name, query, m: list }: { botId: string; name: string; query: string; m: MemoryRowsView }) {
  const { rows, all, loaded } = list;
  const [open, setOpen] = useState<string | undefined>(undefined);
  const [adding, setAdding] = useState(false);
  const headId = useId();
  if (query && rows.length === 0 && !adding) return null;
  const isOpen = (r: MemoryRow) => open === r.id;
  const add = <button type="button" className={s.small} onClick={() => { setAdding(true); }}>{w.add}</button>;
  const form = <AddMemory botId={botId} onDone={() => { setAdding(false); }} />;
  return (
    <section className={s.group} aria-labelledby={headId}>
      <h3 id={headId} className={s.groupTitle}>{p.library.memory}</h3>
      {loaded && all === 0 && !query ? (
        adding ? form : (
          <div className={s.empty}>
            <p className={s.emptyTitle}>{p.library.memoryEmpty(name)}</p>
            {add}
          </div>
        )
      ) : (
        <>
          <ul className={s.list} aria-label={p.library.memory}>
            {rows.map((row) => (
              <li key={row.id}>
                <div className={l.row}>
                  <button type="button" className={s.rowButton} aria-expanded={isOpen(row)} onClick={() => { setOpen(isOpen(row) ? undefined : row.id); }}>
                    <span className={s.rowMain}><span>{row.text}</span></span>
                    {row.pinned && <span className={l.marker}><Pin />{w.onTop}</span>}
                  </button>
                </div>
                <AnimatePresence initial={false}>
                  {isOpen(row) && (
                    <mo.div key="open" className={l.reveal} initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={motion.card}>
                      <OpenMemory m={row} />
                    </mo.div>
                  )}
                </AnimatePresence>
              </li>
            ))}
          </ul>
          <Unfold open={adding}>{form}</Unfold>
          {!adding && loaded && <div className={l.actions}>{add}</div>}
        </>
      )}
    </section>
  );
}
