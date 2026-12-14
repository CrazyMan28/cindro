/**
 * Folders (P05): one line until opened, then each folder with its owner, where it lives and how
 * it syncs. A folder opens to its conflicts (compare, keep both, save a merge) and what was
 * removed; Share and Add a folder ask for your OK. Where a folder lives on a computer is chosen
 * in the Cindro app there (N06); a phone only says so.
 */
import { useState } from "react";
import { connected as common, folders as copy } from "../../../copy/strings";
import type { Conflict, FolderRoot } from "../../../protocol/contractA/methods/folders";
import { useRole } from "../../../services/devices";
import {
  type Bot,
  minutesSince,
  ownerLine,
  placeName,
  syncLine,
  useAsked,
  useBotNames,
  useCompare,
  useConflicts,
  useFolderList,
  usePlaces,
  useRefetchFolders,
  useRemoved,
  useSync,
} from "../../../services/folders";
import { Segmented } from "../../../ui/Segmented";
import { Skeleton } from "../../../ui/Skeleton";
import * as c from "../connected/connected.css";
import * as d from "../devices/devices.css";
import { Section } from "../you/Section";
import * as s from "./folders.css";

export function FoldersSection() {
  const role = useRole();
  return (
    <Section row="folders" title={copy.title}>
      {role === "phone" ? <p className={c.hint}>{copy.phone}</p> : <Folders />}
    </Section>
  );
}

function Folders() {
  const list = useFolderList(true);
  const refetch = useRefetchFolders();
  const bots = useBotNames();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Skeleton loading={!list} onRetry={refetch} lines={1}>
        <div className={d.summary}>
          <p className={d.summaryText}>{list && list.length > 0 ? copy.summary(list.length) : copy.none}</p>
          <button
            type="button"
            className={c.small}
            aria-expanded={open}
            aria-label={open ? common.closeThing(copy.title) : common.openThing(copy.title)}
            onClick={() => { setOpen((o) => !o); }}
          >
            {open ? common.close : common.open}
          </button>
        </div>
      </Skeleton>
      {open && list && (
        <div className={c.fold}>
          {list.length > 0 && (
            <ul className={c.list} aria-label={copy.title}>
              {list.map((root) => (
                <FolderItem key={root.id} root={root} bots={bots} />
              ))}
            </ul>
          )}
          <AddFolder bots={bots} />
        </div>
      )}
    </>
  );
}

function FolderItem({ root, bots }: { root: FolderRoot; bots: Bot[] }) {
  const places = usePlaces();
  const sync = useSync(root.id);
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(false);
  const name = root.name || root.id;
  const line = sync ? syncLine(sync) : undefined;
  return (
    <li className={c.item}>
      <div role={open ? "group" : undefined} aria-label={open ? name : undefined} className={c.fold}>
        <div className={c.itemHead}>
          <div className={c.itemText}>
            <h5 className={c.itemName}>{name}</h5>
            <span className={c.itemSub}>{ownerLine(root, bots)}</span>
          </div>
          <div className={c.buttons}>
            <button type="button" className={c.small} aria-expanded={open} aria-label={open ? common.closeThing(name) : common.openThing(name)} onClick={() => { setOpen((o) => !o); }}>
              {open ? common.close : common.open}
            </button>
            <button type="button" className={c.quiet} aria-expanded={more} aria-label={common.moreFor(name)} onClick={() => { setMore((m) => !m); }}>
              {common.more}
            </button>
          </div>
        </div>
        <div className={s.places}>
          {root.server_path && <p className={s.place}>{copy.on(places.core, root.server_path)}</p>}
          {Object.entries(root.device_paths).map(([key, path]) => (
            <p key={key} className={s.place}>{copy.on(placeName(key, places.devices), path)}</p>
          ))}
        </div>
        {line && (
          <p className={s.sync} role={line.bad ? "status" : undefined}>
            <span className={s.syncDot} data-bad={line.bad} aria-hidden="true" />
            <span>{line.text}</span>
          </p>
        )}
        {open && <Inside root={root} />}
        {more && <Share root={root} name={name} bots={bots} />}
      </div>
    </li>
  );
}

function Inside({ root }: { root: FolderRoot }) {
  const conflicts = useConflicts(root.id, true);
  const removed = useRemoved(root.id, true);
  return (
    <div className={c.fold}>
      <span className={c.subhead}>{copy.needsLook}</span>
      {!conflicts ? (
        <p className={c.hint} aria-busy="true">…</p>
      ) : conflicts.conflicts.length === 0 ? (
        <p className={c.hint}>{copy.allClear}</p>
      ) : (
        <ul className={c.list} aria-label={copy.needsLook}>
          {conflicts.conflicts.map((item) => (
            <ConflictItem key={item.copy} rootId={root.id} item={item} canMerge={conflicts.can_save_merge} />
          ))}
        </ul>
      )}
      {conflicts?.truncated && <p className={c.hint}>{copy.more}</p>}
      {removed && removed.entries.length > 0 && (
        <>
          <span className={c.subhead}>{copy.removed(removed.retention_days)}</span>
          <ul className={s.places} aria-label={copy.removed(removed.retention_days)}>
            {removed.entries.map((e) => (
              <li key={`${e.path}:${String(e.retained_ms)}`} className={s.conflictHead}>
                <span className={s.path}>{e.path}</span>
                <span className={c.itemSub}>{copy.removedWhen(minutesSince(e.retained_ms))}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className={c.hint}>{copy.where}</p>
    </div>
  );
}

function ConflictItem({ rootId, item, canMerge }: { rootId: string; item: Conflict; canMerge: boolean }) {
  const cmp = useCompare(rootId, item);
  const [merging, setMerging] = useState(false);
  const seen = cmp.seen;
  return (
    <li className={s.conflict}>
      <div className={s.conflictHead}>
        <span className={s.path}>{item.path}</span>
        <button
          type="button"
          className={c.small}
          aria-expanded={!!seen}
          aria-label={seen ? common.closeThing(item.path) : copy.compare(item.path)}
          disabled={cmp.busy}
          onClick={() => {
            if (seen) cmp.close();
            else cmp.inspect();
            setMerging(false);
          }}
        >
          {seen ? common.close : copy.compareShort}
        </button>
      </div>
      {cmp.note && <p className={cmp.note === copy.changedMeanwhile ? c.waiting : c.good} role="status">{cmp.note}</p>}
      {seen && (
        <div className={c.fold}>
          <div className={s.sides}>
            <Side title={copy.original} side={seen.original} />
            <Side title={copy.copy(seen.copy_path || item.copy)} side={seen.copy} />
          </div>
          {merging ? (
            <Merge
              start={seen.original.text ?? ""}
              path={copy.merged(seen.path || item.path)}
              busy={cmp.busy}
              onSave={(path, text) => { cmp.resolve({ choice: "save_merge", path, text }); }}
              onCancel={() => { setMerging(false); }}
            />
          ) : (
            <div className={c.buttons}>
              <button type="button" className={c.primary} disabled={cmp.busy} onClick={() => { cmp.resolve({ choice: "keep_both" }); }}>
                {copy.keepBoth}
              </button>
              {canMerge && (
                <button type="button" className={c.small} disabled={cmp.busy} onClick={() => { setMerging(true); }}>
                  {copy.saveMerge}
                </button>
              )}
            </div>
          )}
          {!canMerge && <p className={c.hint}>{copy.noMerge}</p>}
        </div>
      )}
      {cmp.error && <p className={c.error} role="alert">{cmp.error}</p>}
    </li>
  );
}

function Side({ title, side }: { title: string; side: { present: boolean; text?: string | undefined } }) {
  return (
    <div className={s.side}>
      <span className={c.subhead}>{title}</span>
      {!side.present ? (
        <p className={c.hint}>{copy.missing}</p>
      ) : side.text === undefined ? (
        <p className={c.hint}>{copy.notText}</p>
      ) : (
        <pre className={s.text}>{side.text}</pre>
      )}
    </div>
  );
}

function Merge({ start, path, busy, onSave, onCancel }: { start: string; path: string; busy: boolean; onSave: (path: string, text: string) => void; onCancel: () => void }) {
  const [text, setText] = useState(start);
  const [name, setName] = useState(path);
  return (
    <div className={c.form}>
      <label className={c.label}>
        {copy.mergedText}
        <textarea className={s.merge} value={text} onChange={(e) => { setText(e.target.value); }} />
      </label>
      <label className={c.label}>
        {copy.saveAs}
        <input className={c.input} value={name} onChange={(e) => { setName(e.target.value); }} />
      </label>
      <div className={c.buttons}>
        <button type="button" className={c.primary} disabled={busy || !name.trim()} onClick={() => { onSave(name.trim(), text); }}>
          {copy.save}
        </button>
        <button type="button" className={c.quiet} onClick={onCancel}>
          {common.cancel}
        </button>
      </div>
    </div>
  );
}

function Share({ root, name, bots }: { root: FolderRoot; name: string; bots: Bot[] }) {
  const others = bots.filter((b) => b.id !== root.owner);
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState<string | undefined>(undefined);
  const [access, setAccess] = useState<"read" | "read_write">("read");
  const asked = useAsked(copy.shareSaidNo, copy.notShared);
  const recipient = to ?? others[0]?.id;
  return (
    <div className={c.fold}>
      <div className={c.buttons}>
        <button type="button" className={c.small} aria-expanded={open} onClick={() => { setOpen((o) => !o); asked.reset(); }}>
          {copy.share(name)}
        </button>
      </div>
      {open && (
        <fieldset className={c.form}>
          <legend className={c.legend}>{copy.share(name)}</legend>
          {others.length === 0 ? (
            <p className={c.hint}>{copy.nobody}</p>
          ) : (
            <>
              <span className={c.subhead} aria-hidden="true">{copy.shareWith}</span>
              <Segmented label={copy.shareWith} options={others.map((b) => ({ id: b.id, label: b.name }))} value={recipient} onChange={setTo} />
              <span className={c.subhead} aria-hidden="true">{copy.access}</span>
              <Segmented
                label={copy.access}
                options={[
                  { id: "read", label: copy.accessChoices.read },
                  { id: "read_write", label: copy.accessChoices.read_write },
                ]}
                value={access}
                onChange={setAccess}
              />
              <div className={c.buttons}>
                <button
                  type="button"
                  className={c.primary}
                  disabled={asked.busy || asked.waiting || !recipient}
                  onClick={() => {
                    if (!recipient) return;
                    asked.ask((call) => call.run("workspace.grant.request", { bot: root.owner, root_id: root.id, recipient, access }, { reason: copy.share(name) }));
                  }}
                >
                  {copy.askShare}
                </button>
              </div>
            </>
          )}
        </fieldset>
      )}
      <Outcome asked={asked} done={copy.shared} />
    </div>
  );
}

function AddFolder({ bots }: { bots: Bot[] }) {
  const [open, setOpen] = useState(false);
  const [bot, setBot] = useState<string | undefined>(undefined);
  const [name, setName] = useState("");
  const asked = useAsked(copy.saidNo, copy.notAdded);
  const owner = bot ?? bots[0]?.id;
  const showForm = open && !asked.ended?.ok;
  return (
    <div className={c.fold}>
      <div className={c.buttons}>
        <button
          type="button"
          className={c.small}
          aria-expanded={showForm}
          onClick={() => {
            setOpen(!showForm);
            asked.reset();
          }}
        >
          {copy.add}
        </button>
      </div>
      {showForm && (
        <fieldset className={c.form}>
          <legend className={c.legend}>{copy.add}</legend>
          <span className={c.subhead} aria-hidden="true">{copy.whose}</span>
          <Segmented label={copy.whose} options={bots.map((b) => ({ id: b.id, label: b.name }))} value={owner} onChange={setBot} />
          <label className={c.label}>
            {copy.name}
            <input className={c.input} value={name} onChange={(e) => { setName(e.target.value); }} />
          </label>
          <div className={c.buttons}>
            <button
              type="button"
              className={c.primary}
              disabled={asked.busy || asked.waiting || !owner || !name.trim()}
              onClick={() => {
                if (!owner) return;
                asked.ask((call) => call.run("workspace.request_root", { bot: owner, name: name.trim() }, { reason: copy.add }));
              }}
            >
              {copy.addIt}
            </button>
          </div>
        </fieldset>
      )}
      <Outcome asked={asked} done={copy.added(name.trim())} />
    </div>
  );
}

function Outcome({ asked, done }: { asked: ReturnType<typeof useAsked>; done: string }) {
  if (asked.waiting) return <p className={c.waiting} role="status">{common.waiting}</p>;
  if (asked.error) return <p className={c.error} role="alert">{asked.error}</p>;
  if (asked.ended) return <p className={asked.ended.ok ? c.good : c.error} role="status">{asked.ended.ok ? done : asked.ended.text}</p>;
  return null;
}
