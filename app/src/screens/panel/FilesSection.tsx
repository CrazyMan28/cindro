/**
 * The Library's Files (S08): the bot's folder from its root down, with a breadcrumb; a download
 * is checked against Core's sha256 before it is saved; an upload over the limit never leaves.
 * No folder, an empty one, or only part of one each say so with a next step (DESIGN rule 4).
 */
import { useRef } from "react";
import { panel as t } from "../../copy/strings";
import { useChatSession } from "../../services/chat";
import { prefillDraft } from "../../services/composer";
import { type FileEntry, type FilesView, useFiles } from "../../services/panel";
import { useUrlLayer } from "../../shell/urlLayer";
import { Group, Loadable, NoMatch, PanelEmpty, PanelList, PanelRow } from "./parts";
import * as s from "./panel.css";

function Crumbs({ root, dir, open }: { root: string; dir: string; open: (d: string) => void }) {
  const parts = dir ? dir.split("/") : [];
  return (
    <nav aria-label={t.library.folder} className={s.crumbs}>
      <button type="button" className={s.crumb} aria-current={parts.length === 0 ? "location" : undefined} onClick={() => { open(""); }}>
        {root}
      </button>
      {parts.map((p, i) => {
        const to = parts.slice(0, i + 1).join("/");
        return (
          <span key={to} className={s.crumbStep}>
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

function Entry({ e, i, open, download, where }: { e: FileEntry; i: number; open: (d: string) => void; download: (e: FileEntry) => void; where?: string }) {
  if (e.folder) {
    return (
      <PanelRow i={i}>
        <button type="button" className={s.rowButton} aria-label={t.library.openFolder(e.name)} onClick={() => { open(e.path); }}>
          <svg className={s.glyph} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
          </svg>
          <span className={s.rowMain}>{e.name}</span>
          <svg className={s.chevron} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m9 6 6 6-6 6" />
          </svg>
        </button>
      </PanelRow>
    );
  }
  return (
    <PanelRow i={i}>
      <span className={s.rowMain}>
        <span>{e.name}</span>
        <span className={s.rowSub}>{where ? `${where} · ${t.library.size(e.size)}` : t.library.size(e.size)}</span>
      </span>
      <button type="button" className={s.iconOnly} aria-label={t.library.download(e.name)} onClick={() => { download(e); }}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 4v12M6 11l6 6 6-6M5 20h14" />
        </svg>
      </button>
    </PanelRow>
  );
}

const folderOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

/** What the folder holds: a search over it, its entries, or the empty block. */
function Listing({ f, name, query, onClear, onUpload, tell }: { f: FilesView; name: string; query: string; onClear: () => void; onUpload: () => void; tell: (ask: string) => { label: string; onClick: () => void; disabled: boolean } }) {
  const q = query.trim();
  if (q) {
    const found = f.find(q);
    return (
      <>
        {!f.searchesAll && <p className={s.quiet}>{t.library.searchLoaded}</p>}
        {found.length === 0 ? (
          <NoMatch query={query} onClear={onClear} />
        ) : (
          <PanelList label={t.library.files}>
            {found.map((e, i) => <Entry key={e.path} e={e} i={i} open={f.open} download={f.download} where={folderOf(e.path) || f.rootName || name} />)}
          </PanelList>
        )}
      </>
    );
  }
  if (f.synced) return <PanelEmpty title={t.library.synced} body={t.library.syncedBody} action={tell("")} />;
  if (f.loaded && f.entries.length === 0) {
    return (
      <PanelEmpty
        title={t.library.filesEmpty}
        body={t.library.filesEmptyBody}
        action={f.canUpload ? { label: t.library.upload, onClick: onUpload, disabled: f.uploading } : tell("")}
      />
    );
  }
  return (
    <>
      {f.entries.length > 0 && (
        <PanelList label={t.library.files}>
          {f.entries.map((e, i) => <Entry key={e.path} e={e} i={i} open={f.open} download={f.download} />)}
        </PanelList>
      )}
      {f.hasMore && <button type="button" className={s.small} onClick={f.loadMore}>{t.library.more}</button>}
      {f.truncated && <PanelEmpty title={t.library.truncated} action={{ ...tell(t.library.truncatedAsk), label: t.library.truncatedAction(name) }} />}
    </>
  );
}

export function FilesSection({ botId, name, query, onClear, askCindro }: {
  botId: string;
  name: string;
  query: string;
  onClear: () => void;
  askCindro: { ready: boolean; ask: (text: string) => void };
}) {
  const f = useFiles(botId);
  const input = useRef<HTMLInputElement>(null);
  const sid = useChatSession(botId, undefined).sid;
  const panel = useUrlLayer("panel");
  const pick = () => { input.current?.click(); };
  // To the bot's own chat (closing the sheet over it), with `ask` started in the draft.
  const tellWith = (ask: string) => ({
    label: t.library.memoryAction(name),
    disabled: !sid,
    onClick: () => {
      if (sid && ask) prefillDraft(sid, ask);
      panel.close();
    },
  });
  // An empty folder's own block offers Upload; otherwise it sits in the title row.
  const emptyFolder = f.loaded && f.entries.length === 0 && !query.trim();
  const upload = f.canUpload && !f.none && !emptyFolder && (
    <button type="button" className={s.quietAction} disabled={f.uploading} onClick={pick}>
      {f.uploading ? t.library.uploading : t.library.upload}
    </button>
  );
  return (
    <Group id={`${botId}-files`} title={t.library.files} action={upload}>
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
      <Loadable read={f} what={t.library.filesWhat}>
        {f.none ? (
          <PanelEmpty
            title={t.library.noFolder(name)}
            body={t.library.noFolderBody}
            action={{ label: t.library.noFolderAction, disabled: !askCindro.ready, onClick: () => { askCindro.ask(t.library.noFolderAsk(name)); } }}
          />
        ) : (
          <>
            {!query.trim() && <Crumbs root={f.rootName || name} dir={f.dir} open={f.open} />}
            <Listing f={f} name={name} query={query} onClear={onClear} onUpload={pick} tell={tellWith} />
          </>
        )}
      </Loadable>
    </Group>
  );
}
