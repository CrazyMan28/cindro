/**
 * Passwords (P07): each site and how a bot logs in there (by itself, or asking you each time).
 * A Vaultwarden login's style is set in Vaultwarden, so it is read-only here. Add a password takes
 * it from a SecureField once, at send; the address is checked first, so a bad one never costs the
 * password. Vaultwarden: Connect saves its server and three secrets in one secure call, then syncs
 * at once (Core's configure only saves); Sync now is always there.
 */
import { useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { useId, useRef, useState } from "react";
import { vault as copy } from "../../../copy/strings";
import type { VaultEntry } from "../../../protocol/contractA/methods/vault";
import { qk } from "../../../query/keys";
import type { Outcome } from "../../../services/safety";
import { useAskCindro } from "../../../services/settings";
import {
  siteOf,
  usePasswordAdd,
  usePasswordRemove,
  usePasswords,
  usePasswordStyle,
  useVaultwardenConnect,
  useVaultwardenSync,
} from "../../../services/vault";
import { SecureField, type SecureFieldHandle } from "../../../ui/SecureField";
import * as c from "../connected/connected.css";
import { Said } from "../safety/parts";
import { InnerFold } from "./InnerFold";
import * as v from "./vault.css";

const WEB = /^https?:\/\/[^/\s]+/i;
const SECURE_WEB = /^https:\/\/[^/\s]+/i;

export function PasswordsFold({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const client = useQueryClient();
  const ask = useAskCindro();
  const q = usePasswords(true);
  const entries = q.data?.entries;
  const [removing, setRemoving] = useState<string | undefined>(undefined);
  const [adding, setAdding] = useState(false);
  const style = usePasswordStyle();
  const remove = usePasswordRemove();
  const locked = q.data !== undefined && !q.data.open;
  let line: string | undefined;
  if (q.data) line = q.data.open ? copy.passwords.count(q.data.entries.length) : copy.passwords.locked;

  const flip = (e: VaultEntry) => {
    if (style.busy) return;
    void style.run({ id: e.id, origin: e.origin, username: e.username, profile_id: e.profile_id, domain: e.domain, mode: e.mode === "auto" ? "ask" : "auto" });
  };

  return (
    <InnerFold
      row="vault-passwords"
      title={copy.passwords.title}
      line={line}
      failed={q.isError ? copy.passwords.cantRead : undefined}
      onRetry={() => { void client.invalidateQueries({ queryKey: qk.passwords() }); }}
      open={open}
      onToggle={onToggle}
    >
      {locked ? (
        <div className={c.item}>
          <p className={c.line}>{copy.passwords.locked}</p>
          <p className={c.hint}>{copy.passwords.lockedWhy}</p>
          <div className={c.buttons}>
            <button type="button" className={c.small} onClick={() => { ask(copy.passwords.lockedAsk); }}>
              {copy.askCindro}
            </button>
          </div>
        </div>
      ) : (
        <>
          {entries?.length === 0 && <p className={c.hint}>{copy.passwords.none}</p>}
          <ul className={c.list} aria-label={copy.passwords.title}>
            {(entries ?? []).map((e) => {
              const site = siteOf(e.origin);
              const synced = e.source === "vaultwarden";
              const styleWords = e.mode === "auto" ? copy.passwords.styleAuto : copy.passwords.styleAsk;
              const confirming = removing === e.id;
              return (
                <li key={e.id} className={c.item}>
                  <div className={v.row}>
                    <div className={v.rowText}>
                      <span className={c.itemName}>{site}</span>
                      <span className={c.itemSub}>{synced ? copy.passwords.fromVaultwarden(styleWords) : e.username}</span>
                    </div>
                    {!synced && (
                      <div className={v.rowEnd}>
                        <Switch label={copy.passwords.byItselfLabel} name={copy.passwords.byItself(site)} on={e.mode === "auto"} busy={style.busy} onFlip={() => { flip(e); }} />
                        <button
                          type="button"
                          className={v.icon}
                          aria-expanded={confirming}
                          aria-label={copy.passwords.removeThing(site)}
                          onClick={() => { setRemoving(confirming ? undefined : e.id); }}
                        >
                          <Trash2 className={v.glyph} aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </div>
                  {confirming && (
                    <>
                      <p className={c.line}>{copy.passwords.removeEffect(site)}</p>
                      <div className={c.buttons}>
                        <button
                          type="button"
                          className={c.danger}
                          aria-disabled={remove.busy || undefined}
                          onClick={() => {
                            if (remove.busy) return;
                            setRemoving(undefined);
                            void remove.run({ id: e.id });
                          }}
                        >
                          {copy.remove}
                        </button>
                        <button type="button" className={c.quiet} onClick={() => { setRemoving(undefined); }}>
                          {copy.cancel}
                        </button>
                      </div>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
          <Said outcome={style.outcome} onAgain={style.again} />
          <Said outcome={remove.outcome} onAgain={remove.again} />
          {adding ? (
            <AddPassword onDone={() => { setAdding(false); }} />
          ) : (
            <div className={c.buttons}>
              <button type="button" className={c.small} onClick={() => { setAdding(true); }}>
                {copy.passwords.add}
              </button>
            </div>
          )}
          <Vaultwarden count={(entries ?? []).filter((e) => e.source === "vaultwarden").length} />
        </>
      )}
    </InnerFold>
  );
}

/** A switch with its words beside it (the words are part of the target); `name` says which site. */
export function Switch({ label, name, on, busy = false, onFlip }: { label: string; name: string; on: boolean; busy?: boolean; onFlip: () => void }) {
  return (
    <label className={v.switchRow}>
      <span>{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={name}
        aria-disabled={busy || undefined}
        data-state={busy ? "pending" : on ? "on" : "off"}
        className={v.toggle}
        onClick={() => { if (!busy) onFlip(); }}
      />
    </label>
  );
}

function AddPassword({ onDone }: { onDone: () => void }) {
  const add = usePasswordAdd();
  const [origin, setOrigin] = useState("");
  const [username, setUsername] = useState("");
  const [auto, setAuto] = useState(false);
  const [bad, setBad] = useState(false);
  const field = useRef<SecureFieldHandle>(null);
  const [filled, setFilled] = useState(false);
  const ready = origin.trim() !== "" && filled && !add.busy;
  const save = async () => {
    if (!ready) return;
    // Checked before the password leaves its field: a bad address never costs it.
    if (!WEB.test(origin.trim())) {
      setBad(true);
      return;
    }
    const password = field.current?.take() ?? "";
    if (!password) return;
    const r = await add.run({ origin: origin.trim(), username: username.trim(), password, mode: auto ? "auto" : "ask" });
    if (r) onDone();
  };
  return (
    <fieldset className={c.form}>
      <legend className={c.legend}>{copy.passwords.add}</legend>
      <label className={c.label}>
        {copy.passwords.site}
        <input
          type="url"
          className={c.input}
          value={origin}
          placeholder={copy.passwords.https}
          aria-invalid={bad || undefined}
          onChange={(e) => {
            setOrigin(e.target.value);
            setBad(false);
          }}
        />
      </label>
      {bad && <p className={c.error}>{copy.passwords.siteScheme}</p>}
      <label className={c.label}>
        {copy.passwords.username}
        <input className={c.input} value={username} autoComplete="off" onChange={(e) => { setUsername(e.target.value); }} />
      </label>
      <label className={c.label}>
        {copy.passwords.password}
        <SecureField ref={field} label={copy.passwords.password} onShape={(sh) => { setFilled(sh.length > 0); }} />
      </label>
      <Switch label={copy.passwords.byItselfLabel} name={copy.passwords.byItselfLabel} on={auto} onFlip={() => { setAuto((a) => !a); }} />
      <p className={c.hint}>{copy.keys.hint}</p>
      <div className={c.buttons}>
        <button type="button" className={c.primary} aria-disabled={!ready || undefined} onClick={() => { void save(); }}>
          {copy.save}
        </button>
        <button type="button" className={c.quiet} onClick={onDone}>
          {copy.cancel}
        </button>
      </div>
      <Said outcome={add.outcome} onAgain={add.again} canAgain={false} />
    </fieldset>
  );
}

/** Core's refusal to sync before Vaultwarden is set up, in plain words. */
const syncWords = (o: Outcome): Outcome => (o.kind === "failed" && /configure vaultwarden first/i.test(o.why) ? { ...o, why: copy.passwords.vwFirst } : o);

function Vaultwarden({ count }: { count: number }) {
  const head = useId();
  const sync = useVaultwardenSync();
  const [connecting, setConnecting] = useState(false);
  // Core can't say whether Vaultwarden is set up; one connected here, or a synced password, says so.
  const [setUp, setSetUp] = useState(false);
  const connected = count > 0 || setUp;
  let sub: string = copy.passwords.vwNot;
  if (count > 0) sub = copy.passwords.vwConnected(count);
  else if (setUp) sub = copy.passwords.vwConfigured;
  return (
    <section className={c.item} aria-labelledby={head}>
      <div className={v.row}>
        <div className={v.rowText}>
          <h6 id={head} className={c.itemName}>
            {copy.passwords.vaultwarden}
          </h6>
          <span className={c.itemSub}>{sub}</span>
        </div>
        <div className={v.rowEnd}>
          <button type="button" className={connected ? c.small : c.quiet} aria-disabled={sync.busy || undefined} onClick={() => { if (!sync.busy) void sync.run({}); }}>
            {sync.busy ? copy.passwords.syncing : copy.passwords.sync}
          </button>
          {!connecting && (
            <button type="button" className={connected ? c.quiet : c.small} onClick={() => { setConnecting(true); }}>
              {connected ? copy.passwords.vwOther : copy.passwords.vwConnect}
            </button>
          )}
        </div>
      </div>
      <p className={c.hint}>{copy.passwords.vwHint}</p>
      {!connected && <p className={c.hint}>{copy.passwords.syncedBefore}</p>}
      {sync.result && sync.outcome.kind === "saved" ? (
        <p className={c.good} role="status">
          {copy.passwords.synced(sync.result.added, sync.result.updated, sync.result.removed)}
        </p>
      ) : (
        <Said outcome={syncWords(sync.outcome)} onAgain={sync.again} />
      )}
      {connecting && (
        <ConnectForm
          onCancel={() => { setConnecting(false); }}
          onConnected={() => {
            setConnecting(false);
            setSetUp(true);
            // Core's configure only saves: sync at once so the passwords come in.
            void sync.run({});
          }}
        />
      )}
    </section>
  );
}

function ConnectForm({ onCancel, onConnected }: { onCancel: () => void; onConnected: () => void }) {
  const connect = useVaultwardenConnect();
  const [server, setServer] = useState("");
  const [collection, setCollection] = useState("");
  const [bad, setBad] = useState(false);
  const id = useRef<SecureFieldHandle>(null);
  const secret = useRef<SecureFieldHandle>(null);
  const master = useRef<SecureFieldHandle>(null);
  const [filled, setFilled] = useState({ id: false, secret: false, master: false });
  const ready = server.trim() !== "" && collection.trim() !== "" && filled.id && filled.secret && filled.master && !connect.busy;
  const send = async () => {
    if (!ready) return;
    // Core takes only https; checked before the secrets leave their fields.
    if (!SECURE_WEB.test(server.trim())) {
      setBad(true);
      return;
    }
    const params = {
      server: server.trim(),
      collection_id: collection.trim(),
      client_id: id.current?.take() ?? "",
      client_secret: secret.current?.take() ?? "",
      master_password: master.current?.take() ?? "",
    };
    setFilled({ id: false, secret: false, master: false });
    const r = await connect.run(params);
    if (r) onConnected();
  };
  const shape = (k: keyof typeof filled) => (sh: { length: number }) => { setFilled((f) => (f[k] === sh.length > 0 ? f : { ...f, [k]: sh.length > 0 })); };
  return (
    <fieldset className={c.form}>
      <legend className={c.legend}>{copy.passwords.vwConnect}</legend>
      <label className={c.label}>
        {copy.passwords.vwServer}
        <input
          type="url"
          className={c.input}
          value={server}
          placeholder={copy.passwords.https}
          aria-invalid={bad || undefined}
          onChange={(e) => {
            setServer(e.target.value);
            setBad(false);
          }}
        />
      </label>
      {bad && <p className={c.error}>{copy.passwords.vwServerScheme}</p>}
      <label className={c.label}>
        {copy.passwords.vwCollection}
        <input className={c.input} value={collection} onChange={(e) => { setCollection(e.target.value); }} />
      </label>
      <label className={c.label}>
        {copy.passwords.vwClientKey}
        <SecureField ref={id} label={copy.passwords.vwClientKey} onShape={shape("id")} />
      </label>
      <label className={c.label}>
        {copy.passwords.vwClientSecret}
        <SecureField ref={secret} label={copy.passwords.vwClientSecret} onShape={shape("secret")} />
      </label>
      <label className={c.label}>
        {copy.passwords.vwMaster}
        <SecureField ref={master} label={copy.passwords.vwMaster} onShape={shape("master")} />
      </label>
      <div className={c.buttons}>
        <button type="button" className={c.primary} aria-disabled={!ready || undefined} onClick={() => { void send(); }}>
          {copy.passwords.connect}
        </button>
        <button type="button" className={c.quiet} onClick={onCancel}>
          {copy.cancel}
        </button>
      </div>
      <Said outcome={connect.outcome} onAgain={connect.again} canAgain={false} />
    </fieldset>
  );
}
