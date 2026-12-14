/**
 * Passwords (P07): each site and how a bot logs in there (by itself, or asking you each time).
 * A Vaultwarden login's style is set in Vaultwarden, so it is read-only here. Add a password takes
 * it from a SecureField once, at send. Vaultwarden: connected shows Sync now; not, Connect asks
 * for its three secrets in one secure call.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import { vault as copy } from "../../../copy/strings";
import type { VaultEntry } from "../../../protocol/contractA/methods/vault";
import { qk } from "../../../query/keys";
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
import { Fold, Said } from "../safety/parts";

export function PasswordsFold({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const client = useQueryClient();
  const q = usePasswords(true);
  const entries = q.data?.entries;
  const [removing, setRemoving] = useState<string | undefined>(undefined);
  const [adding, setAdding] = useState(false);
  const style = usePasswordStyle();
  const remove = usePasswordRemove();
  let line: string | undefined;
  if (q.data) line = q.data.open ? copy.passwords.count(q.data.entries.length) : copy.passwords.locked;
  else if (q.isError) line = copy.passwords.locked;

  const flip = (e: VaultEntry) => {
    if (style.busy) return;
    void style.run({ id: e.id, origin: e.origin, username: e.username, profile_id: e.profile_id, domain: e.domain, mode: e.mode === "auto" ? "ask" : "auto" });
  };

  return (
    <Fold row="vault-passwords" title={copy.passwords.title} line={line} open={open} onToggle={onToggle} onRetry={() => { void client.invalidateQueries({ queryKey: qk.passwords() }); }}>
      {q.data && !q.data.open ? null : (
        <>
          <ul className={c.list} aria-label={copy.passwords.title}>
            {(entries ?? []).map((e) => {
              const site = siteOf(e.origin);
              const synced = e.source === "vaultwarden";
              const styleWords = e.mode === "auto" ? copy.passwords.styleAuto : copy.passwords.styleAsk;
              const confirming = removing === e.id;
              return (
                <li key={e.id} className={c.item}>
                  <div className={c.itemHead}>
                    <div className={c.itemText}>
                      <h5 className={c.itemName}>{site}</h5>
                      <span className={c.itemSub}>{synced ? copy.passwords.fromVaultwarden(styleWords) : styleWords}</span>
                    </div>
                    {!synced && (
                      <div className={c.buttons}>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={e.mode === "auto"}
                          aria-label={copy.passwords.byItself(site)}
                          aria-disabled={style.busy || undefined}
                          className={c.switchTrack}
                          onClick={() => { flip(e); }}
                        >
                          <span className={c.switchKnob} />
                        </button>
                        <button
                          type="button"
                          className={c.quiet}
                          aria-expanded={confirming}
                          aria-label={copy.passwords.removeThing(site)}
                          onClick={() => { setRemoving(confirming ? undefined : e.id); }}
                        >
                          {copy.remove}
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
    </Fold>
  );
}

function AddPassword({ onDone }: { onDone: () => void }) {
  const add = usePasswordAdd();
  const [origin, setOrigin] = useState("");
  const [username, setUsername] = useState("");
  const field = useRef<SecureFieldHandle>(null);
  const [filled, setFilled] = useState(false);
  const ready = origin.trim() !== "" && filled && !add.busy;
  const save = async () => {
    if (!ready) return;
    const password = field.current?.take() ?? "";
    if (!password) return;
    const r = await add.run({ origin: origin.trim(), username: username.trim(), password, mode: "ask" });
    if (r) onDone();
  };
  return (
    <fieldset className={c.form}>
      <legend className={c.legend}>{copy.passwords.add}</legend>
      <label className={c.label}>
        {copy.passwords.site}
        <input type="url" className={c.input} value={origin} onChange={(e) => { setOrigin(e.target.value); }} />
      </label>
      <label className={c.label}>
        {copy.passwords.username}
        <input className={c.input} value={username} autoComplete="off" onChange={(e) => { setUsername(e.target.value); }} />
      </label>
      <label className={c.label}>
        {copy.passwords.password}
        <SecureField ref={field} label={copy.passwords.password} onShape={(sh) => { setFilled(sh.length > 0); }} />
      </label>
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

function Vaultwarden({ count }: { count: number }) {
  const head = useId();
  const sync = useVaultwardenSync();
  const [connecting, setConnecting] = useState(false);
  const connected = count > 0;
  return (
    <section className={c.item} aria-labelledby={head}>
      <div className={c.itemHead}>
        <div className={c.itemText}>
          <h5 id={head} className={c.itemName}>
            {copy.passwords.vaultwarden}
          </h5>
          <span className={c.itemSub}>{connected ? copy.passwords.vwConnected(count) : copy.passwords.vwNot}</span>
        </div>
        <div className={c.buttons}>
          {connected && (
            <button type="button" className={c.small} aria-disabled={sync.busy || undefined} onClick={() => { if (!sync.busy) void sync.run({}); }}>
              {sync.busy ? copy.passwords.syncing : copy.passwords.sync}
            </button>
          )}
          {!connecting && (
            <button type="button" className={connected ? c.quiet : c.small} onClick={() => { setConnecting(true); }}>
              {copy.passwords.vwConnect}
            </button>
          )}
        </div>
      </div>
      <p className={c.hint}>{copy.passwords.vwHint}</p>
      {sync.result && sync.outcome.kind === "saved" ? (
        <p className={c.good} role="status">
          {copy.passwords.synced(sync.result.added, sync.result.updated, sync.result.removed)}
        </p>
      ) : (
        <Said outcome={sync.outcome} onAgain={sync.again} />
      )}
      {connecting && <ConnectForm onDone={() => { setConnecting(false); }} />}
    </section>
  );
}

function ConnectForm({ onDone }: { onDone: () => void }) {
  const connect = useVaultwardenConnect();
  const [server, setServer] = useState("");
  const [collection, setCollection] = useState("");
  const id = useRef<SecureFieldHandle>(null);
  const secret = useRef<SecureFieldHandle>(null);
  const master = useRef<SecureFieldHandle>(null);
  const [filled, setFilled] = useState({ id: false, secret: false, master: false });
  const ready = server.trim() !== "" && collection.trim() !== "" && filled.id && filled.secret && filled.master && !connect.busy;
  const send = async () => {
    if (!ready) return;
    const params = {
      server: server.trim(),
      collection_id: collection.trim(),
      client_id: id.current?.take() ?? "",
      client_secret: secret.current?.take() ?? "",
      master_password: master.current?.take() ?? "",
    };
    setFilled({ id: false, secret: false, master: false });
    const r = await connect.run(params);
    if (r) onDone();
  };
  const shape = (k: keyof typeof filled) => (sh: { length: number }) => { setFilled((f) => (f[k] === sh.length > 0 ? f : { ...f, [k]: sh.length > 0 })); };
  return (
    <fieldset className={c.form}>
      <legend className={c.legend}>{copy.passwords.vwConnect}</legend>
      <label className={c.label}>
        {copy.passwords.vwServer}
        <input type="url" className={c.input} value={server} onChange={(e) => { setServer(e.target.value); }} />
      </label>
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
        <button type="button" className={c.quiet} onClick={onDone}>
          {copy.cancel}
        </button>
      </div>
      <Said outcome={connect.outcome} onAgain={connect.again} canAgain={false} />
    </fieldset>
  );
}
