/**
 * More (P07): browser profiles (whose each is and what it is for, who else shares it, changed in
 * a small picker, Remove after saying what goes with it, and a new one) and the vault's key
 * backup. A key backup opens with the recovery PIN, so without one it says to set it first. Save
 * goes straight to a file; Restore says what it replaces first. Core's folder paths never show.
 */
import { useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown, FileText, Trash2 } from "lucide-react";
import { useId, useRef, useState } from "react";
import { vault as copy } from "../../../copy/strings";
import { DOMAINS, type BrowserProfile } from "../../../protocol/contractA/methods/vault";
import { qk } from "../../../query/keys";
import { useAllBots } from "../../../services/bots";
import {
  useBrowserProfiles,
  useKeyBackup,
  useKeyRestore,
  useProfileCreate,
  useProfileRemove,
  useProfileShare,
  useRecoveryPin,
} from "../../../services/vault";
import { SecureField, type SecureFieldHandle } from "../../../ui/SecureField";
import * as c from "../connected/connected.css";
import { Said } from "../safety/parts";
import { InnerFold } from "./InnerFold";
import * as v from "./vault.css";

type Bot = { id: string; name: string };
const domainWords = (d: string): string => copy.more.domains[d] ?? d;
const nameOf = (bots: readonly Bot[], id: string): string => bots.find((b) => b.id === id)?.name ?? copy.more.aRemovedBot;

export function MoreFold({ open, onToggle, onOpenPin }: { open: boolean; onToggle: () => void; onOpenPin: () => void }) {
  const client = useQueryClient();
  return (
    <InnerFold row="vault-more" title={copy.more.title} line={copy.more.line} open={open} onToggle={onToggle} onRetry={() => { void client.invalidateQueries({ queryKey: qk.browserProfiles() }); }}>
      <Profiles />
      <KeyBackup onOpenPin={onOpenPin} />
    </InnerFold>
  );
}

function Profiles() {
  const q = useBrowserProfiles(true);
  const all = useAllBots();
  const bots = all ?? [];
  const share = useProfileShare();
  const remove = useProfileRemove();
  const [removing, setRemoving] = useState<string | undefined>(undefined);
  const [picking, setPicking] = useState<string | undefined>(undefined);
  const [making, setMaking] = useState(false);
  const profiles = q.data?.profiles ?? [];
  return (
    <>
      <h6 className={c.subhead}>{copy.more.profiles}</h6>
      {q.isError && <p className={c.error}>{copy.cantRead}</p>}
      {q.data && profiles.length === 0 && <p className={c.hint}>{copy.more.noProfiles}</p>}
      {all && q.data && profiles.length > 0 && (
        <ul className={c.list} aria-label={copy.more.profiles}>
          {profiles.map((p) => (
            <ProfileItem
              key={p.id}
              profile={p}
              bots={bots}
              busy={share.busy || remove.busy}
              picking={picking === p.id}
              removing={removing === p.id}
              onPick={() => { setPicking(picking === p.id ? undefined : p.id); }}
              onShare={(botId, on) => { void share.run({ id: p.id, bot_id: botId, on }); }}
              onAskRemove={() => { setRemoving(removing === p.id ? undefined : p.id); }}
              onRemove={() => {
                setRemoving(undefined);
                void remove.run({ id: p.id });
              }}
            />
          ))}
        </ul>
      )}
      <Said outcome={share.outcome} onAgain={share.again} />
      <Said outcome={remove.outcome} onAgain={remove.again} />
      {making ? (
        <NewProfile bots={bots} onDone={() => { setMaking(false); }} />
      ) : (
        <div className={c.buttons}>
          <button type="button" className={c.small} onClick={() => { setMaking(true); }}>
            {copy.more.newProfile}
          </button>
        </div>
      )}
    </>
  );
}

function ProfileItem({ profile: p, bots, busy, picking, removing, onPick, onShare, onAskRemove, onRemove }: {
  profile: BrowserProfile;
  bots: readonly Bot[];
  busy: boolean;
  picking: boolean;
  removing: boolean;
  onPick: () => void;
  onShare: (botId: string, on: boolean) => void;
  onAskRemove: () => void;
  onRemove: () => void;
}) {
  const owner = nameOf(bots, p.bot_id);
  const thing = copy.more.profileThing(owner);
  const others = bots.filter((b) => b.id !== p.bot_id);
  const sharers = p.shared_with.map((id) => nameOf(bots, id));
  const group = useId();
  const sub = [sharers.length > 0 ? copy.more.sharedWith(sharers) : copy.more.notShared, p.lock_holder ? copy.more.inUse : ""].filter(Boolean);
  return (
    <li className={c.item}>
      <div className={v.row}>
        <div className={v.rowText}>
          <span className={c.itemName}>{copy.more.profileName(owner, domainWords(p.trust_domain))}</span>
          {sub.map((s) => (
            <span key={s} className={c.itemSub}>
              {s}
            </span>
          ))}
        </div>
        <div className={v.rowEnd}>
          {others.length > 0 && (
            <button type="button" className={c.small} aria-expanded={picking} aria-label={copy.more.changeSharingOf(thing)} onClick={onPick}>
              {copy.more.changeSharing}
            </button>
          )}
          <button type="button" className={v.icon} aria-expanded={removing} aria-label={copy.more.removeThing(thing)} onClick={onAskRemove}>
            <Trash2 className={v.glyph} aria-hidden="true" />
          </button>
        </div>
      </div>
      {picking && (
        <div role="group" aria-labelledby={group} className={c.label}>
          <span id={group}>{copy.more.shareTitle}</span>
          <div className={v.choices}>
            {others.map((b) => {
              const on = p.shared_with.includes(b.id);
              return (
                <label key={b.id} className={v.choice}>
                  <input
                    type="checkbox"
                    className={v.choiceInput}
                    checked={on}
                    aria-label={copy.more.shareWith(thing, b.name)}
                    aria-disabled={busy || undefined}
                    onChange={() => { if (!busy) onShare(b.id, !on); }}
                  />
                  {on && <Check className={v.choiceMark} aria-hidden="true" />}
                  {b.name}
                </label>
              );
            })}
          </div>
          <div className={c.buttons}>
            <button type="button" className={c.quiet} onClick={onPick}>
              {copy.more.done}
            </button>
          </div>
        </div>
      )}
      {removing && (
        <>
          <p className={c.line}>{copy.more.removeEffect(thing)}</p>
          <div className={c.buttons}>
            <button type="button" className={c.danger} aria-disabled={busy || undefined} onClick={() => { if (!busy) onRemove(); }}>
              {copy.remove}
            </button>
            <button type="button" className={c.quiet} onClick={onAskRemove}>
              {copy.cancel}
            </button>
          </div>
        </>
      )}
    </li>
  );
}

function NewProfile({ bots, onDone }: { bots: readonly Bot[]; onDone: () => void }) {
  const create = useProfileCreate();
  const [picked, setPicked] = useState("");
  const [domain, setDomain] = useState<string>("personal");
  const group = useId();
  // Until a bot is picked, the one the select shows is the one it's for.
  const bot = picked || bots[0]?.id || "";
  const make = async () => {
    if (create.busy || !bot) return;
    const r = await create.run({ bot_id: bot, domain });
    if (r) onDone();
  };
  return (
    <fieldset className={c.form}>
      <legend className={c.legend}>{copy.more.newProfile}</legend>
      <label className={c.label}>
        {copy.more.for}
        <span className={v.selectWrap}>
          <select className={v.select} value={bot} onChange={(e) => { setPicked(e.target.value); }}>
            {bots.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
          <ChevronDown className={v.selectIcon} aria-hidden="true" />
        </span>
      </label>
      <div role="radiogroup" aria-labelledby={group} className={c.label}>
        <span id={group}>{copy.more.usedFor}</span>
        <div className={v.choices}>
          {DOMAINS.map((d) => (
            <label key={d} className={v.choice}>
              <input type="radio" className={v.choiceInput} name={group} checked={domain === d} onChange={() => { setDomain(d); }} />
              {domainWords(d)}
            </label>
          ))}
        </div>
      </div>
      <div className={c.buttons}>
        <button type="button" className={c.primary} aria-disabled={create.busy || !bot || undefined} onClick={() => { void make(); }}>
          {copy.more.make}
        </button>
        <button type="button" className={c.quiet} onClick={onDone}>
          {copy.cancel}
        </button>
      </div>
      <Said outcome={create.outcome} onAgain={create.again} />
    </fieldset>
  );
}

/** The key backup: it opens with the recovery PIN, so it needs one first. */
function KeyBackup({ onOpenPin }: { onOpenPin: () => void }) {
  const pin = useRecoveryPin().data;
  return (
    <>
      <h6 className={c.subhead}>{copy.more.backup}</h6>
      <p className={c.hint}>{copy.more.backupHint}</p>
      {pin && !pin.set ? (
        <div className={c.buttons}>
          <p className={c.line}>{copy.more.backupNeedsPin}</p>
          <button type="button" className={c.small} onClick={onOpenPin}>
            {copy.more.setPin}
          </button>
        </div>
      ) : (
        <div className={c.buttons}>
          <Backup />
        </div>
      )}
      <Restore />
    </>
  );
}

function Backup() {
  const { state, save } = useKeyBackup();
  const [opened, setOpened] = useState(false);
  const field = useRef<SecureFieldHandle>(null);
  const [filled, setFilled] = useState(false);
  const busy = state.kind === "saving";
  if (!opened) {
    return (
      <button type="button" className={c.small} onClick={() => { setOpened(true); }}>
        {copy.more.backup}
      </button>
    );
  }
  return (
    <fieldset className={c.form}>
      <legend className={c.legend}>{copy.more.backup}</legend>
      <label className={c.label}>
        {copy.more.pinField}
        <SecureField ref={field} label={copy.more.pinField} numeric onShape={(sh) => { setFilled(sh.length > 0); }} />
      </label>
      <div className={c.buttons}>
        <button
          type="button"
          className={c.primary}
          aria-disabled={busy || !filled || undefined}
          onClick={() => { if (!busy && filled) void save(() => field.current?.take() ?? ""); }}
        >
          {busy ? copy.more.saving : copy.more.saveBackup}
        </button>
        <button type="button" className={c.quiet} onClick={() => { setOpened(false); }}>
          {copy.cancel}
        </button>
      </div>
      {state.kind === "saved" && (
        <p className={c.good} role="status">
          {copy.more.backupSaved}
        </p>
      )}
      {state.kind === "error" && (
        <p className={c.error} role="status">
          {state.why}
        </p>
      )}
    </fieldset>
  );
}

function Restore() {
  const restore = useKeyRestore();
  const [opened, setOpened] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const file = useRef<File | undefined>(undefined);
  const input = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const field = useRef<SecureFieldHandle>(null);
  const [filled, setFilled] = useState(false);
  const ready = fileName !== "" && filled && !restore.busy;
  const send = async () => {
    const f = file.current;
    if (!f || !ready) return;
    setConfirming(false);
    const blob = (await f.text()).trim();
    const pin = field.current?.take() ?? "";
    if (!blob || !pin) return;
    await restore.run({ blob, pin });
  };
  if (!opened) {
    return (
      <div className={c.buttons}>
        <button type="button" className={c.quiet} onClick={() => { setOpened(true); }}>
          {copy.more.restore}
        </button>
      </div>
    );
  }
  return (
    <fieldset className={c.form}>
      <legend className={c.legend}>{copy.more.restore}</legend>
      <input
        ref={input}
        type="file"
        className={v.hiddenInput}
        aria-label={copy.more.file}
        accept=".txt,text/plain"
        tabIndex={-1}
        hidden
        onChange={(e) => {
          file.current = e.target.files?.[0];
          setFileName(file.current?.name ?? "");
        }}
      />
      <div className={c.buttons}>
        {fileName && (
          <span className={v.fileChip}>
            <FileText className={v.glyph} aria-hidden="true" />
            {fileName}
          </span>
        )}
        <button type="button" className={c.small} onClick={() => { input.current?.click(); }}>
          {fileName ? copy.more.chooseOther : copy.more.chooseFile}
        </button>
      </div>
      <label className={c.label}>
        {copy.more.pinField}
        <SecureField ref={field} label={copy.more.pinField} numeric onShape={(sh) => { setFilled(sh.length > 0); }} />
      </label>
      {confirming ? (
        <>
          <p className={c.line}>{copy.more.restoreEffect}</p>
          <div className={c.buttons}>
            <button type="button" className={c.danger} aria-disabled={!ready || undefined} onClick={() => { void send(); }}>
              {copy.more.restoreIt}
            </button>
            <button type="button" className={c.quiet} onClick={() => { setConfirming(false); }}>
              {copy.cancel}
            </button>
          </div>
        </>
      ) : (
        <div className={c.buttons}>
          <button type="button" className={c.primary} aria-disabled={!ready || undefined} onClick={() => { if (ready) setConfirming(true); }}>
            {copy.more.restoreButton}
          </button>
          <button type="button" className={c.quiet} onClick={() => { setOpened(false); }}>
            {copy.cancel}
          </button>
        </div>
      )}
      <Said outcome={restore.outcome} onAgain={restore.again} savedWords={copy.more.restored} canAgain={false} />
    </fieldset>
  );
}
