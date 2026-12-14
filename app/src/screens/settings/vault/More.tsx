/**
 * More (P07): browser profiles (whose each is, what it is for, which other bots share it, Remove
 * after saying what goes with it, and a new one) and the vault's key backup (Save goes straight
 * to a file; Restore says what it replaces first). Core's folder paths are never shown.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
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
} from "../../../services/vault";
import { SecureField, type SecureFieldHandle } from "../../../ui/SecureField";
import * as c from "../connected/connected.css";
import { Fold, Said } from "../safety/parts";

type Bot = { id: string; name: string };
const domainWords = (d: string): string => copy.more.domains[d] ?? d;
const nameOf = (bots: readonly Bot[], id: string): string => bots.find((b) => b.id === id)?.name ?? id;

export function MoreFold({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const client = useQueryClient();
  return (
    <Fold row="vault-more" title={copy.more.title} line={copy.more.line} open={open} onToggle={onToggle} onRetry={() => { void client.invalidateQueries({ queryKey: qk.browserProfiles() }); }}>
      <Profiles />
      <Backup />
      <Restore />
    </Fold>
  );
}

function Profiles() {
  const q = useBrowserProfiles(true);
  const all = useAllBots();
  const bots = all ?? [];
  const share = useProfileShare();
  const remove = useProfileRemove();
  const [removing, setRemoving] = useState<string | undefined>(undefined);
  const [making, setMaking] = useState(false);
  const profiles = q.data?.profiles ?? [];
  return (
    <>
      {q.data && profiles.length === 0 && <p className={c.hint}>{copy.more.noProfiles}</p>}
      {all && q.data && (
      <ul className={c.list} aria-label={copy.more.profiles}>
        {profiles.map((p) => (
          <ProfileItem
            key={p.id}
            profile={p}
            bots={bots}
            busy={share.busy || remove.busy}
            removing={removing === p.id}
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

function ProfileItem({ profile: p, bots, busy, removing, onShare, onAskRemove, onRemove }: {
  profile: BrowserProfile;
  bots: readonly Bot[];
  busy: boolean;
  removing: boolean;
  onShare: (botId: string, on: boolean) => void;
  onAskRemove: () => void;
  onRemove: () => void;
}) {
  const owner = nameOf(bots, p.bot_id);
  const thing = copy.more.profileThing(owner);
  const others = bots.filter((b) => b.id !== p.bot_id);
  return (
    <li className={c.item}>
      <div className={c.itemHead}>
        <div className={c.itemText}>
          <h5 className={c.itemName}>{copy.more.profileName(owner, domainWords(p.trust_domain))}</h5>
          {p.lock_holder && <span className={c.itemSub}>{copy.more.inUse}</span>}
        </div>
        <button type="button" className={c.quiet} aria-expanded={removing} aria-label={copy.more.removeThing(thing)} onClick={onAskRemove}>
          {copy.remove}
        </button>
      </div>
      {others.map((b) => {
        const on = p.shared_with.includes(b.id);
        return (
          <div key={b.id} className={c.itemHead}>
            <span className={c.itemSub}>{b.name}</span>
            <button
              type="button"
              role="switch"
              aria-checked={on}
              aria-label={copy.more.shareWith(thing, b.name)}
              aria-disabled={busy || undefined}
              className={c.switchTrack}
              onClick={() => { if (!busy) onShare(b.id, !on); }}
            >
              <span className={c.switchKnob} />
            </button>
          </div>
        );
      })}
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
  const [bot, setBot] = useState(bots[0]?.id ?? "");
  const [domain, setDomain] = useState<string>("personal");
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
        <select className={c.input} value={bot} onChange={(e) => { setBot(e.target.value); }}>
          {bots.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </label>
      <label className={c.label}>
        {copy.more.usedFor}
        <select className={c.input} value={domain} onChange={(e) => { setDomain(e.target.value); }}>
          {DOMAINS.map((d) => (
            <option key={d} value={d}>
              {domainWords(d)}
            </option>
          ))}
        </select>
      </label>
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

function Backup() {
  const { state, save } = useKeyBackup();
  const [opened, setOpened] = useState(false);
  const field = useRef<SecureFieldHandle>(null);
  const [filled, setFilled] = useState(false);
  const busy = state.kind === "saving";
  if (!opened) {
    return (
      <div className={c.buttons}>
        <button type="button" className={c.small} onClick={() => { setOpened(true); }}>
          {copy.more.backup}
        </button>
      </div>
    );
  }
  return (
    <fieldset className={c.form}>
      <legend className={c.legend}>{copy.more.backup}</legend>
      <p className={c.hint}>{copy.more.backupHint}</p>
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
  const [hasFile, setHasFile] = useState(false);
  const field = useRef<SecureFieldHandle>(null);
  const [filled, setFilled] = useState(false);
  const ready = hasFile && filled && !restore.busy;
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
        <button type="button" className={c.small} onClick={() => { setOpened(true); }}>
          {copy.more.restore}
        </button>
      </div>
    );
  }
  return (
    <fieldset className={c.form}>
      <legend className={c.legend}>{copy.more.restore}</legend>
      <label className={c.label}>
        {copy.more.file}
        <input
          type="file"
          className={c.input}
          accept=".txt,text/plain"
          onChange={(e) => {
            file.current = e.target.files?.[0];
            setHasFile(file.current !== undefined);
          }}
        />
      </label>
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
