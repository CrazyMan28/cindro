/**
 * Folders (P05): one line until opened that says only what needs you (copies to compare, a folder
 * not syncing). Each folder is its name and one short line; opened, it says who may use it, where
 * it lives (a path to copy per place), how it syncs (with a fix when it doesn't), its conflicts (one
 * diff of the two copies, keep both, a merge that starts from both) and what was removed. Share and
 * Add a folder ask for your OK. Where a folder lives on another computer is chosen in the Cindro app
 * there (N06); in the app on this computer Cindro is asked; a phone only says so.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { connected as common, folders as copy } from "../../../copy/strings";
import type { Conflict, ConflictSide, FolderRoot, Inspected, SyncStatus } from "../../../protocol/contractA/methods/folders";
import { useRole } from "../../../services/devices";
import {
  type AskWords,
  type Bot,
  type Resolved,
  isDesktopApp,
  lineDiff,
  mergeStart,
  minutesSince,
  ownerLine,
  ownerWords,
  pathParts,
  placeName,
  shareLine,
  sharesOf,
  syncLine,
  syncState,
  useAsked,
  useCompare,
  useConflicts,
  useFolderBots,
  useFolderHealth,
  useFolderList,
  usePlaces,
  useRefetchFolders,
  useRemoved,
  useSync,
} from "../../../services/folders";
import { useAskCindroAbout } from "../../../services/settings";
import { CopyButton } from "../../../ui/CopyButton";
import { ReceiptPill } from "../../../ui/ReceiptPill";
import { Segmented } from "../../../ui/Segmented";
import { srOnly } from "../../../ui/ui.css";
import * as c from "../connected/connected.css";
import { Press, Slow } from "../connected/Pending";
import * as d from "../devices/devices.css";
import { Section } from "../you/Section";
import * as s from "./folders.css";

export function FoldersSection() {
  const role = useRole();
  const phone = role === "phone";
  // The section's own read (P01's Section): outlines until Core answers, "Not connected" with no Core.
  const list = useFolderList(!phone);
  const refetch = useRefetchFolders();
  return (
    <Section row="folders" title={copy.title} loading={!phone && !list} onRetry={refetch} lines={1}>
      {phone ? <p className={c.hint}>{copy.phone}</p> : list && <Folders list={list} />}
    </Section>
  );
}

function Folders({ list }: { list: FolderRoot[] }) {
  const bots = useFolderBots();
  const health = useFolderHealth(list);
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className={d.summary}>
        <div className={s.summaryChips}>
          <p className={d.summaryText}>{list.length > 0 ? copy.summary(list.length) : copy.none}</p>
          {health.notSyncing > 0 && <span className={c.attention} data-tone="bad">{copy.notSyncing(health.notSyncing)}</span>}
          {health.toCompare > 0 && <span className={c.attention}>{copy.toCompare(health.toCompare)}</span>}
        </div>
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
      {open && (
        <div className={c.foldSoft}>
          {list.length > 0 && (
            <ul className={c.list} aria-label={copy.title}>
              {list.map((root) => (
                <FolderItem key={root.id} root={root} bots={bots} sync={health.byId[root.id]?.sync} copies={health.byId[root.id]?.conflicts ?? 0} />
              ))}
            </ul>
          )}
          <AddFolder bots={bots} />
        </div>
      )}
    </>
  );
}

function FolderItem({ root, bots, sync, copies }: { root: FolderRoot; bots: Bot[]; sync: SyncStatus | undefined; copies: number }) {
  const [open, setOpen] = useState(false);
  const name = root.name || root.id;
  const state = sync ? syncState(sync) : undefined;
  return (
    <li className={c.item}>
      <div role={open ? "group" : undefined} aria-label={open ? name : undefined} className={c.foldSoft}>
        <div className={c.itemHead}>
          <div className={c.itemText}>
            <h5 className={c.itemName}>{name}</h5>
            <span className={c.clip}>{ownerLine(root, bots)}</span>
            {(copies > 0 || state) && (
              <span className={s.states}>
                {copies > 0 && <span className={c.state}>{copy.copiesLine(copies)}</span>}
                {state && <span className={c.state} data-tone={state.tone}>{state.text}</span>}
              </span>
            )}
          </div>
          <div className={c.buttons}>
            <button type="button" className={c.small} aria-expanded={open} aria-label={open ? common.closeThing(name) : common.openThing(name)} onClick={() => { setOpen((o) => !o); }}>
              {open ? common.close : common.open}
            </button>
          </div>
        </div>
        {open && <Inside root={root} name={name} bots={bots} />}
      </div>
    </li>
  );
}

function Inside({ root, name, bots }: { root: FolderRoot; name: string; bots: Bot[] }) {
  return (
    <div className={c.foldSoft}>
      <NeedsLook root={root} />
      <Who root={root} name={name} bots={bots} />
      <Where root={root} name={name} />
      <HowSyncs root={root} name={name} />
      <Removed root={root} name={name} />
    </div>
  );
}

function Who({ root, name, bots }: { root: FolderRoot; name: string; bots: Bot[] }) {
  const ask = useAskCindroAbout();
  const [sharing, setSharing] = useState(false);
  const botName = (id: string) => bots.find((b) => b.id === id)?.name ?? id;
  return (
    <div className={s.section}>
      <h6 className={c.subhead}>{copy.who}</h6>
      <ul className={s.who}>
        <li className={s.whoRow}>
          <span className={c.line}>{ownerWords(root, bots)}</span>
        </li>
        {sharesOf(root).map(([bot, access]) => (
          <li key={bot} className={s.whoRow}>
            <span className={c.line}>{shareLine(bot, access, bots)}</span>
            <button type="button" className={c.quiet} aria-label={copy.stopSharingThing(name, botName(bot))} onClick={() => { ask(copy.stopSharingAsk(botName(bot), name)); }}>
              {copy.stopSharing}
            </button>
          </li>
        ))}
      </ul>
      <div className={c.buttons}>
        <button type="button" className={c.small} aria-expanded={sharing} aria-label={copy.shareThing(name)} onClick={() => { setSharing((o) => !o); }}>
          {copy.share}
        </button>
      </div>
      {sharing && <Share root={root} name={name} bots={bots} />}
    </div>
  );
}

function Where({ root, name }: { root: FolderRoot; name: string }) {
  const places = usePlaces();
  const ask = useAskCindroAbout();
  const rows: { key: string; place: string; path: string }[] = [];
  if (root.server_path) rows.push({ key: "core", place: places.core, path: root.server_path });
  for (const [key, path] of Object.entries(root.device_paths)) rows.push({ key, place: placeName(key, places.devices), path });
  return (
    <div className={s.section}>
      <h6 className={c.subhead}>{copy.where}</h6>
      {rows.length > 0 && (
        <ul className={s.places} aria-label={copy.where}>
          {rows.map((r) => (
            <li key={r.key} className={s.place}>
              <div className={c.itemText}>
                <h6 className={s.placeName}>{r.place}</h6>
                <PathText path={r.path} />
              </div>
              <CopyButton text={r.path} />
            </li>
          ))}
        </ul>
      )}
      {isDesktopApp() ? (
        <div className={c.buttons}>
          <button type="button" className={c.small} onClick={() => { ask(copy.whereHereAsk(name)); }}>
            {copy.whereHere(name)}
          </button>
        </div>
      ) : (
        <p className={c.hint}>{copy.whereHint}</p>
      )}
    </div>
  );
}

/** The path as one text (so it reads and matches whole), with a break allowed after each separator. */
function PathText({ path }: { path: string }) {
  const parts = pathParts(path);
  return (
    <span className={s.path}>
      {parts.flatMap((part, i) => (i === 0 ? [part] : [<wbr key={`w${String(i)}`} />, part]))}
    </span>
  );
}

function HowSyncs({ root, name }: { root: FolderRoot; name: string }) {
  const { sync, retry } = useSync(root.id);
  const ask = useAskCindroAbout();
  if (!sync) return null;
  const line = syncLine(sync);
  return (
    <div className={s.section}>
      <h6 className={c.subhead}>{copy.howSyncs}</h6>
      {line.bad ? (
        <>
          <p className={c.error}>{line.text}</p>
          <div className={c.buttons}>
            <button type="button" className={c.small} onClick={retry}>
              {copy.tryAgain}
            </button>
            <button type="button" className={c.quiet} onClick={() => { ask(copy.fixSyncAsk(name, line.text)); }}>
              {copy.fixSync(name)}
            </button>
          </div>
        </>
      ) : (
        <p className={s.syncLine}>{line.text}</p>
      )}
    </div>
  );
}

function NeedsLook({ root }: { root: FolderRoot }) {
  const conflicts = useConflicts(root.id);
  const heading = useRef<HTMLHeadingElement>(null);
  const [outcome, setOutcome] = useState<string | undefined>(undefined);
  const done = useCallback((text: string) => {
    setOutcome(text);
    heading.current?.focus();
  }, []);
  return (
    <div className={s.section}>
      <h6 ref={heading} tabIndex={-1} className={c.subhead}>{copy.needsLook}</h6>
      {outcome && <ReceiptPill tone="done" parts={[outcome]} />}
      {!conflicts ? (
        <Slow text={copy.comparingLine} />
      ) : conflicts.items.length === 0 ? (
        <p className={c.hint}>{copy.allClear}</p>
      ) : (
        <ul className={c.list} aria-label={copy.needsLook}>
          {conflicts.items.map((item) => (
            <ConflictItem key={item.copy} rootId={root.id} item={item} canMerge={conflicts.canMerge} onDone={done} onStart={() => { setOutcome(undefined); }} />
          ))}
        </ul>
      )}
      {conflicts?.next && (
        <div className={c.buttons}>
          <Press className={c.small} busy={conflicts.loading} busyLabel={copy.showingMore} onPress={conflicts.showMore}>
            {copy.showMore}
          </Press>
        </div>
      )}
      {conflicts?.error && <p className={c.error} role="alert">{conflicts.error}</p>}
    </div>
  );
}

function ConflictItem({ rootId, item, canMerge, onDone, onStart }: { rootId: string; item: Conflict; canMerge: boolean; onDone: (text: string) => void; onStart: () => void }) {
  const cmp = useCompare(rootId, item, onDone);
  const [merging, setMerging] = useState(false);
  const seen = cmp.seen;
  const busy = cmp.inspecting || cmp.resolving;
  return (
    <li className={s.conflict}>
      <div className={s.conflictHead}>
        <span className={s.conflictPath}>{item.path}</span>
        <Press
          className={c.small}
          busy={cmp.inspecting && !seen}
          busyLabel={copy.comparing}
          expanded={!!seen}
          label={seen ? common.closeThing(item.path) : copy.compare(item.path)}
          onPress={() => {
            setMerging(false);
            if (seen) cmp.close();
            else {
              onStart();
              cmp.inspect();
            }
          }}
        >
          {seen ? common.close : copy.compareShort}
        </Press>
      </div>
      {cmp.inspecting && !seen && <Slow text={copy.comparingLine} />}
      {cmp.note && <p className={c.progress} role="status">{cmp.note}</p>}
      {seen && (
        <div className={c.foldSoft}>
          <Diff seen={seen} path={seen.path || item.path} />
          {merging ? (
            <Merge
              start={mergeStart(seen)}
              path={seen.path || item.path}
              busy={cmp.resolving}
              onSave={(path, text) => cmp.resolve({ choice: "save_merge", path, text })}
              onCancel={() => { setMerging(false); }}
            />
          ) : (
            <>
              <div className={c.buttons}>
                <Press className={c.primary} busy={busy} busyLabel={cmp.resolving ? copy.keepingBoth : copy.keepBoth} onPress={() => { void cmp.resolve({ choice: "keep_both" }); }}>
                  {copy.keepBoth}
                </Press>
                {canMerge && (
                  <button type="button" className={c.small} onClick={() => { setMerging(true); }}>
                    {copy.saveMerge}
                  </button>
                )}
              </div>
              <p className={c.hint}>{copy.keepBothWill(seen.copy_path || item.copy)}</p>
              {cmp.resolving && <Slow text={copy.savingLine} />}
            </>
          )}
          {!canMerge && <p className={c.hint}>{copy.noMerge}</p>}
        </div>
      )}
      {cmp.error && <p className={c.error} role="alert">{cmp.error}</p>}
    </li>
  );
}

function sideWords(which: string, side: ConflictSide): string {
  if (!side.present) return `${which} · ${copy.missing}`;
  return copy.sideLine(which, side.modified_ms ? copy.changed(minutesSince(side.modified_ms)) : "", side.size !== undefined ? copy.bytes(side.size) : "");
}

function Diff({ seen, path }: { seen: Inspected; path: string }) {
  const a = seen.original;
  const b = seen.copy;
  const both = a.text !== undefined && b.text !== undefined;
  return (
    <section className={s.diff} aria-label={copy.twoCopies(path)}>
      <p className={s.sideLine}>{sideWords(copy.original, a)}</p>
      <p className={s.sideLine}>{sideWords(copy.other, b)}</p>
      {both ? (
        <div className={s.lines}>
          {lineDiff(a.text ?? "", b.text ?? "").map((l, i) => (
            <div key={i} className={s.lineRow} data-kind={l.kind}>
              <span aria-hidden="true">{l.kind === "original" ? "−" : l.kind === "copy" ? "+" : ""}</span>
              <span>
                {l.kind !== "same" && <span className={srOnly}>{l.kind === "original" ? copy.onlyOriginal : copy.onlyCopy}</span>}
                <span>{l.text}</span>
              </span>
            </div>
          ))}
        </div>
      ) : (
        (a.present || b.present) && <p className={c.hint}>{copy.notText}</p>
      )}
    </section>
  );
}

function Merge({ start, path, busy, onSave, onCancel }: { start: string; path: string; busy: boolean; onSave: (path: string, text: string) => Promise<Resolved>; onCancel: () => void }) {
  const [text, setText] = useState(start);
  const [n, setN] = useState(1);
  const [name, setName] = useState(() => copy.merged(path));
  return (
    <div className={c.form}>
      <label className={c.label}>
        {copy.mergedText}
        <textarea className={s.merge} value={text} autoFocus onChange={(e) => { setText(e.target.value); }} />
      </label>
      <label className={c.label}>
        {copy.saveAs}
        <input className={c.input} value={name} onChange={(e) => { setName(e.target.value); }} />
      </label>
      <div className={c.buttons}>
        <Press
          className={c.primary}
          busy={busy}
          busyLabel={copy.saving}
          disabled={!name.trim()}
          onPress={() => {
            void onSave(name.trim(), text).then((how) => {
              if (how !== "taken") return;
              // The name is taken: offer the next one, never the same again.
              setN(n + 1);
              setName(copy.merged(path, n + 1));
            });
          }}
        >
          {copy.save}
        </Press>
        <button type="button" className={c.quiet} onClick={onCancel}>
          {common.cancel}
        </button>
      </div>
      {busy && <Slow text={copy.savingLine} />}
    </div>
  );
}

function Removed({ root, name }: { root: FolderRoot; name: string }) {
  const removed = useRemoved(root.id);
  const ask = useAskCindroAbout();
  if (!removed || removed.entries.length === 0) return null;
  const title = copy.removed(removed.retention_days);
  return (
    <div className={s.section}>
      <h6 className={c.subhead}>{title}</h6>
      <ul className={s.places} aria-label={title}>
        {removed.entries.map((e) => (
          <li key={`${e.path}:${String(e.retained_ms)}`} className={s.removed}>
            <span className={s.conflictPath}>{e.path}</span>
            <span className={c.itemSub}>{copy.removedWhen(minutesSince(e.retained_ms))}</span>
          </li>
        ))}
      </ul>
      <div className={c.buttons}>
        <button type="button" className={c.quiet} onClick={() => { ask(copy.bringBackAsk(name)); }}>
          {copy.bringBack}
        </button>
      </div>
    </div>
  );
}

const SHARE_WORDS: AskWords = { no: copy.shareSaidNo, ranOut: copy.shareRanOut, notDone: copy.notShared };
const ADD_WORDS: AskWords = { no: copy.saidNo, ranOut: copy.ranOut, notDone: copy.notAdded };

function Share({ root, name, bots }: { root: FolderRoot; name: string; bots: Bot[] }) {
  const others = bots.filter((b) => b.id !== root.owner);
  const [to, setTo] = useState<string | undefined>(undefined);
  const [access, setAccess] = useState<"read" | "read_write">("read");
  const asked = useAsked(SHARE_WORDS);
  const recipient = to ?? others[0]?.id;
  return (
    <>
      <fieldset className={c.form}>
        <legend className={srOnly}>{copy.shareThing(name)}</legend>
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
              <Press
                className={c.primary}
                busy={asked.busy || asked.waiting}
                busyLabel={asked.busy ? copy.asking : copy.askShare}
                disabled={!recipient}
                onPress={() => {
                  if (!recipient) return;
                  asked.ask((call) => call.run("workspace.grant.request", { bot: root.owner, root_id: root.id, recipient, access }, { reason: copy.shareThing(name) }));
                }}
              >
                {copy.askShare}
              </Press>
            </div>
          </>
        )}
      </fieldset>
      <Outcome asked={asked} done={copy.shared} />
    </>
  );
}

function AddFolder({ bots }: { bots: Bot[] }) {
  const [open, setOpen] = useState(false);
  const [bot, setBot] = useState<string | undefined>(undefined);
  const [name, setName] = useState("");
  const asked = useAsked(ADD_WORDS);
  const owner = bot ?? bots[0]?.id;
  const showForm = open && !asked.ended?.ok;
  return (
    <div className={c.foldSoft}>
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
          <legend className={srOnly}>{copy.add}</legend>
          <span className={c.subhead} aria-hidden="true">{copy.whose}</span>
          <Segmented label={copy.whose} options={bots.map((b) => ({ id: b.id, label: b.name }))} value={owner} onChange={setBot} />
          <label className={c.label}>
            {copy.name}
            <input className={c.input} value={name} onChange={(e) => { setName(e.target.value); }} />
          </label>
          <div className={c.buttons}>
            <Press
              className={c.primary}
              busy={asked.busy || asked.waiting}
              busyLabel={asked.busy ? copy.asking : copy.addIt}
              disabled={!owner || !name.trim()}
              onPress={() => {
                if (!owner) return;
                asked.ask((call) => call.run("workspace.request_root", { bot: owner, name: name.trim() }, { reason: copy.add }));
              }}
            >
              {copy.addIt}
            </Press>
          </div>
        </fieldset>
      )}
      <Outcome asked={asked} done={copy.added(name.trim())} />
    </div>
  );
}

/** Takes the focus when it shows, so a screen reader hears it and Tab goes on from here. */
function Focused({ className, children }: { className: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  return (
    <div ref={ref} tabIndex={-1} className={className} role="status">
      {children}
    </div>
  );
}

function Outcome({ asked, done }: { asked: ReturnType<typeof useAsked>; done: string }) {
  if (asked.waiting) return <WaitingLine />;
  if (asked.error) return <p className={c.error} role="alert">{asked.error}</p>;
  if (!asked.ended) return null;
  if (asked.ended.ok) {
    return (
      <Focused className={s.outcome}>
        <ReceiptPill tone="done" parts={[done]} />
      </Focused>
    );
  }
  return <p className={asked.ended.no ? c.hint : c.error} role="status">{asked.ended.text}</p>;
}

function WaitingLine() {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  return (
    <p ref={ref} tabIndex={-1} className={c.waiting} role="status">
      {common.waiting}
    </p>
  );
}
