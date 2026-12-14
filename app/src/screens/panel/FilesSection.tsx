/**
 * The Library's Files (S08): the bot's folder from its root down, with a breadcrumb; a download
 * is checked against Core's sha256 before it is saved; an upload over the limit never leaves.
 */
import { useId, useRef } from "react";
import { panel as t } from "../../copy/strings";
import type { FileEntry, FilesView } from "../../services/panel";
import { matches } from "./libraryQuery";
import * as s from "./panel.css";

const KiB = 1024;
const sizeWords = (n: number) => (n < KiB ? `${String(n)} B` : n < KiB * KiB ? `${String(Math.round(n / KiB))} KB` : `${String(Math.round(n / KiB / KiB))} MB`);

function Crumbs({ name, dir, open }: { name: string; dir: string; open: (d: string) => void }) {
  const parts = dir ? dir.split("/") : [];
  return (
    <nav aria-label={t.library.folder} className={s.crumbs}>
      <button type="button" className={s.crumb} aria-current={parts.length === 0 ? "location" : undefined} onClick={() => { open(""); }}>
        {name}
      </button>
      {parts.map((p, i) => {
        const to = parts.slice(0, i + 1).join("/");
        return (
          <span key={to}>
            <span aria-hidden="true">/</span>
            <button type="button" className={s.crumb} aria-current={i === parts.length - 1 ? "location" : undefined} onClick={() => { open(to); }}>
              {p}
            </button>
          </span>
        );
      })}
    </nav>
  );
}

function Entry({ e, open, download }: { e: FileEntry; open: (d: string) => void; download: (e: FileEntry) => void }) {
  if (e.folder) {
    return (
      <li className={s.row}>
        <button type="button" className={s.rowButton} aria-label={t.library.openFolder(e.name)} onClick={() => { open(e.path); }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
          </svg>
          <span>{e.name}</span>
        </button>
      </li>
    );
  }
  return (
    <li className={s.row}>
      <span className={s.rowMain}>
        <span>{e.name}</span>
        <span className={s.rowSub}>{sizeWords(e.size)}</span>
      </span>
      <button type="button" className={s.iconOnly} aria-label={t.library.download(e.name)} onClick={() => { download(e); }}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 4v12M6 11l6 6 6-6M5 20h14" />
        </svg>
      </button>
    </li>
  );
}

/** `query` is the Library's search, already trimmed and lower-cased; a search with no hit hides the list. */
export function FilesSection({ f, name, query }: { f: FilesView; name: string; query: string }) {
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const shown = f.entries.filter((e) => matches(query, e.name));
  if (query && shown.length === 0) return null;
  const upload = (
    <>
      <input
        ref={input}
        type="file"
        tabIndex={-1}
        className={s.hiddenInput}
        aria-label={t.library.upload}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) f.upload(file);
        }}
      />
      <button type="button" className={s.small} disabled={!f.canUpload} onClick={() => input.current?.click()}>
        {t.library.upload}
      </button>
    </>
  );
  const empty = f.loaded && f.entries.length === 0;
  return (
    <section className={s.group} aria-labelledby={id}>
      <h3 id={id} className={s.groupTitle}>{t.library.files}</h3>
      {f.none ? (
        <div className={s.empty}>
          <p className={s.emptyTitle}>{t.library.noFolder(name)}</p>
          {upload}
        </div>
      ) : (
        <>
          <Crumbs name={name} dir={f.dir} open={f.open} />
          {empty ? (
            <div className={s.empty}>
              <p className={s.emptyTitle}>{t.library.filesEmpty}</p>
              {upload}
            </div>
          ) : (
            <>
              {shown.length > 0 && (
                <ul className={s.list} aria-label={t.library.files}>
                  {shown.map((e) => <Entry key={e.path} e={e} open={f.open} download={f.download} />)}
                </ul>
              )}
              <div className={s.actions}>
                {f.hasMore && <button type="button" className={s.small} onClick={f.loadMore}>{t.library.more}</button>}
                {upload}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
