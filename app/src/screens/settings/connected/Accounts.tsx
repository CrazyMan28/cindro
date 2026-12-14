/**
 * Accounts (P03): Google, GitHub and Canvas, one line each, one that needs you first. A connected
 * account opens to who can use it — one line per bot, Change opens that bot's switches — Google's
 * mail line, and under More: instant mail and Disconnect. Core's states: `connected`, `revoked`
 * (Not connected, Connect again) and `error` (Needs signing in again). Keys go from their
 * SecureField to Core once, at send, and are gone after.
 */
import { useEffect, useId, useRef, useState } from "react";
import { connected as copy } from "../../../copy/strings";
import type { Connection, Grants } from "../../../protocol/contractA/methods/connected";
import { useBotRows } from "../../../services/bots";
import {
  type AccountState,
  type Service,
  SERVICES,
  accountState,
  addressOk,
  allowedScopes,
  heldAsk,
  untilDate,
  useAccounts,
  useAskWords,
  useHeldCall,
  useMailWatch,
  useRefetchConnected,
  useSetGrants,
  useWaitingWords,
  plainText,
} from "../../../services/connected";
import { SecureField, type SecureFieldHandle } from "../../../ui/SecureField";
import { Skeleton } from "../../../ui/Skeleton";
import { Toggle3 } from "../../../ui/Toggle3";
import { Section } from "../you/Section";
import * as s from "./connected.css";
import { Fold } from "./Fold";
import { Outcome } from "./parts";
import { moveRows } from "./rows";

const a = copy.accounts;
const nameOf = (id: string) => a.services[id] ?? id;
const scopeLabel = (scope: string) => a.scopes[scope] ?? scope;
const RANK: Readonly<Record<AccountState, number>> = { needs: 0, connected: 1, off: 2 };

export function AccountsSection() {
  const data = useAccounts();
  const refetch = useRefetchConnected();
  const rows = data
    ? SERVICES.map((id) => ({ id, conn: data.connections.find((c) => c.id === id) })).sort(
        (x, y) => RANK[accountState(x.conn)] - RANK[accountState(y.conn)],
      )
    : [];
  return (
    <Section row="accounts" title={a.title}>
      <Skeleton loading={!data} onRetry={() => { refetch("accounts"); }} lines={3}>
        {data && (
          <ul className={s.list} aria-label={a.title} onKeyDown={moveRows}>
            {rows.map(({ id, conn }) => (
              <AccountRow key={id} service={id} conn={conn} grants={data.grants} scopes={data.scopes} />
            ))}
          </ul>
        )}
      </Skeleton>
    </Section>
  );
}

function AccountRow({ service, conn, grants, scopes }: { service: Service; conn: Connection | undefined; grants: Grants; scopes: string[] }) {
  const name = nameOf(service);
  const state = accountState(conn);
  const [open, setOpen] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const head = useRef<HTMLButtonElement>(null);
  const ask = useAskWords();
  const refetch = useRefetchConnected();
  const on = state === "connected";
  const status = on ? (conn?.account ? a.connectedAs(conn.account) : a.connectedNoName) : state === "needs" ? a.needsLook : a.notConnected;
  const backToHead = () => { head.current?.focus(); };
  const closeForm = () => {
    setConnecting(false);
    backToHead();
  };
  let label: string;
  let text: string;
  let expanded: boolean | undefined;
  if (on) {
    label = open ? copy.closeThing(name) : copy.openThing(name);
    text = open ? copy.close : copy.open;
    expanded = open;
  } else if (connecting) {
    label = copy.closeThing(name);
    text = copy.close;
    expanded = true;
  } else {
    label = state === "needs" ? a.reconnectThing(name) : a.connectThing(name);
    text = state === "needs" ? a.reconnect : a.connect;
    expanded = service === "google" ? undefined : false;
  }
  const press = () => {
    if (on) setOpen((o) => !o);
    else if (service === "google") ask(a.askGoogle);
    else setConnecting((c) => !c);
  };
  return (
    <li className={state === "needs" ? s.itemNeeds : s.item}>
      <div className={s.itemHead}>
        <div className={s.itemText}>
          <h5 className={s.itemName}>{name}</h5>
          <span className={state === "needs" ? s.itemSubNeeds : s.itemSub}>{status}</span>
        </div>
        <button ref={head} type="button" data-head className={on ? s.quiet : s.small} aria-expanded={expanded} aria-label={label} onClick={press}>
          {text}
        </button>
      </div>
      <Fold open={on && open && conn !== undefined}>
        {conn && (
          <AccountOpen
            service={service}
            name={name}
            conn={conn}
            grants={grants}
            scopes={scopes}
            onRevoked={() => {
              setOpen(false);
              refetch("accounts");
              backToHead();
            }}
          />
        )}
      </Fold>
      <Fold open={!on && connecting && service !== "google"}>
        <KeyForm service={service} name={name} onClose={closeForm} />
      </Fold>
    </li>
  );
}

function AccountOpen(p: { service: Service; name: string; conn: Connection; grants: Grants; scopes: string[]; onRevoked: () => void }) {
  const [more, setMore] = useState(false);
  return (
    <>
      <WhoCanUse service={p.service} name={p.name} conn={p.conn} grants={p.grants} scopes={p.scopes} />
      {p.service === "google" && <MailLine />}
      <div className={s.buttons}>
        <button type="button" className={s.quietStart} aria-expanded={more} aria-label={more ? copy.lessFor(p.name) : copy.moreFor(p.name)} onClick={() => { setMore((m) => !m); }}>
          {more ? copy.less : copy.more}
        </button>
      </div>
      <Fold open={more}>
        {p.service === "google" && <InstantMail />}
        <Disconnect service={p.service} name={p.name} onDone={p.onRevoked} />
      </Fold>
    </>
  );
}

function WhoCanUse({ service, name, conn, grants, scopes }: { service: Service; name: string; conn: Connection; grants: Grants; scopes: string[] }) {
  const bots = useBotRows();
  const headId = useId();
  const [editing, setEditing] = useState<string | undefined>(undefined);
  const [back, setBack] = useState<string | undefined>(undefined);
  const changeButtons = useRef(new Map<string, HTMLButtonElement>());
  useEffect(() => {
    if (back) changeButtons.current.get(back)?.focus();
  }, [back]);
  const { allowed, missing } = allowedScopes(service, conn, scopes);
  if (!bots) return null;
  return (
    <div className={s.group}>
      <h5 id={headId} className={s.subhead}>{a.who(name)}</h5>
      <ul className={s.list} aria-label={a.who(name)}>
        {bots.map((b) => {
          const has = (grants[b.id] ?? []).filter((x) => allowed.includes(x));
          const open = editing === b.id;
          return (
            <li key={b.id} className={s.group}>
              <div className={s.whoRow}>
                <span className={s.itemText}>
                  <span className={s.whoName}>{b.name}</span>
                  <span className={s.itemSub}>{has.length ? has.map(scopeLabel).join(", ") : a.nothing}</span>
                </span>
                {!open && (
                  <button
                    ref={(el) => { if (el) changeButtons.current.set(b.id, el); else changeButtons.current.delete(b.id); }}
                    type="button"
                    className={s.quiet}
                    aria-label={a.changeFor(b.name)}
                    onClick={() => { setBack(undefined); setEditing(b.id); }}
                  >
                    {a.change}
                  </button>
                )}
              </div>
              {open && (
                <BotEditor
                  bot={b}
                  service={service}
                  name={name}
                  allowed={allowed}
                  missing={missing}
                  grants={grants[b.id] ?? []}
                  onDone={() => { setEditing(undefined); setBack(b.id); }}
                />
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function BotEditor(p: { bot: { id: string; name: string }; service: Service; name: string; allowed: string[]; missing: string[]; grants: string[]; onDone: () => void }) {
  const setGrants = useSetGrants();
  const call = useHeldCall();
  const words = useWaitingWords();
  const [scope, setScope] = useState<string | undefined>(undefined);
  const flip = async (x: string, on: boolean) => {
    setScope(x);
    const label = scopeLabel(x);
    const reason = on ? a.grantReason(p.bot.name, label) : a.ungrantReason(p.bot.name, label);
    const r = await call.run(on ? "connector.grant" : "connector.ungrant", { bot: p.bot.id, scope: x }, { reason });
    if (r?.grants && !heldAsk(r)) setGrants(r.grants);
  };
  const held = call.busy || call.waiting !== undefined;
  return (
    <div role="group" aria-label={a.canUse(p.bot.name, p.name)} className={s.editor}>
      {p.allowed.map((x) => {
        const has = p.grants.includes(x);
        const value = scope === x && call.waiting ? "pending" : has ? "on" : "off";
        return (
          <Toggle3
            key={x}
            label={scopeLabel(x)}
            value={value}
            waiting={words}
            busy={held && value !== "pending"}
            onChange={(next) => { void flip(x, next); }}
          />
        );
      })}
      {p.service === "google" && <p className={s.hint}>{a.sendingAsks}</p>}
      {p.missing.length > 0 && <p className={s.hint}>{a.notAllowed(p.name, p.missing.map(scopeLabel).join(", "))}</p>}
      <Outcome call={call} switchSays />
      <div className={s.buttons}>
        <button type="button" className={s.small} aria-label={a.doneFor(p.bot.name)} onClick={p.onDone}>
          {a.done}
        </button>
      </div>
    </div>
  );
}

function MailLine() {
  const w = useMailWatch(true);
  if (!w) return null;
  return (
    <div className={s.itemText}>
      <p className={s.line}>{w.mode === "push" ? a.mailPush(untilDate(w.watch_expiry)) : a.mailPoll}</p>
      {w.error && <p className={s.error}>{plainText(w.error)}</p>}
    </div>
  );
}

function InstantMail() {
  const w = useMailWatch(true);
  const refetch = useRefetchConnected();
  const call = useHeldCall();
  const ask = useAskWords();
  const hintId = useId();
  const [project, setProject] = useState("");
  if (!w) return null;
  const push = w.mode === "push";
  const go = async () => {
    if (call.busy || call.waiting) return;
    if (!push && !project.trim()) return;
    const r = push ? await call.run("connector.google.watch.stop", {}) : await call.run("connector.google.watch.setup", { project: project.trim() });
    if (r) refetch("mail");
  };
  const waits = call.busy || call.waiting !== undefined || (!push && !project.trim());
  return (
    <div className={s.group}>
      {!push && (
        <>
          <div className={s.buttons}>
            <button type="button" className={s.small} onClick={() => { ask(a.mailAskWords); }}>
              {a.mailAsk}
            </button>
          </div>
          <label className={s.label}>
            {a.mailProject}
            <input className={s.input} aria-describedby={hintId} value={project} onChange={(e) => { setProject(e.target.value); }} />
          </label>
          <p id={hintId} className={s.hint}>{a.mailProjectHint}</p>
        </>
      )}
      <div className={s.buttons}>
        <button type="button" className={s.quiet} aria-disabled={waits || undefined} onClick={() => { void go(); }}>
          {push ? a.mailOff : a.mailOn}
        </button>
      </div>
      <Outcome call={call} />
    </div>
  );
}

function Disconnect({ service, name, onDone }: { service: Service; name: string; onDone: () => void }) {
  const [asking, setAsking] = useState(false);
  const [back, setBack] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const call = useHeldCall(onDone);
  useEffect(() => {
    if (asking) cancel.current?.focus();
    else if (back) opener.current?.focus();
  }, [asking, back]);
  const go = async () => {
    if (call.busy || call.waiting) return;
    const r = await call.run("connector.revoke", { id: service }, { reason: a.disconnect(name) });
    if (r && !heldAsk(r)) onDone();
  };
  if (!asking) {
    return (
      <div className={s.buttons}>
        <button ref={opener} type="button" className={s.quietStart} onClick={() => { setAsking(true); }}>
          {a.disconnect(name)}
        </button>
      </div>
    );
  }
  return (
    <div className={s.form}>
      <p className={s.line}>{a.disconnectWill(name)}</p>
      <div className={s.buttons}>
        <button type="button" className={s.danger} aria-disabled={call.busy || call.waiting !== undefined || undefined} onClick={() => { void go(); }}>
          {a.disconnectShort}
        </button>
        <button ref={cancel} type="button" className={s.quiet} onClick={() => { setAsking(false); setBack(true); call.clear(); }}>
          {copy.cancel}
        </button>
      </div>
      <Outcome call={call} />
    </div>
  );
}

/** GitHub's key, or Canvas's address and key: the key is taken once, at send. */
function KeyForm({ service, name, onClose }: { service: Service; name: string; onClose: () => void }) {
  const key = useRef<SecureFieldHandle>(null);
  const address = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const refetch = useRefetchConnected();
  const call = useHeldCall(() => { onClose(); });
  const [url, setUrl] = useState("");
  const [local, setLocal] = useState<string | undefined>(undefined);
  const [taken, setTaken] = useState(false);
  const canvas = service === "canvas";
  useEffect(() => {
    if (canvas) address.current?.focus();
    else key.current?.focus();
  }, [canvas]);
  const send = async () => {
    if (call.busy || call.waiting) return;
    setLocal(undefined);
    if (canvas && !addressOk(url)) {
      setLocal(copy.httpsOnly);
      address.current?.focus();
      return;
    }
    const token = key.current?.take() ?? "";
    if (!token) {
      key.current?.focus();
      return;
    }
    setTaken(true);
    const opts = { secure: true, reason: a.connectReason(name) };
    const r = canvas
      ? await call.run("connector.canvas.set", { base_url: url.trim(), token }, opts)
      : await call.run("connector.github.token.set", { token }, opts);
    if (!r) return;
    refetch("accounts");
    if (!heldAsk(r)) onClose();
  };
  const failed = call.error !== undefined || call.saidNo;
  const paste = () => {
    call.clear();
    setTaken(false);
    key.current?.focus();
  };
  const busy = call.busy || call.waiting !== undefined;
  return (
    <div
      role="group"
      aria-labelledby={titleId}
      className={s.form}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <h5 id={titleId} className={s.formTitle}>{a.connectThing(name)}</h5>
      {canvas && (
        <label className={s.label}>
          {a.canvasAddress}
          <input ref={address} type="url" className={s.input} aria-label={a.canvasAddress} value={url} onChange={(e) => { setUrl(e.target.value); }} />
        </label>
      )}
      <label className={s.label}>
        {canvas ? a.canvasKey : a.githubKey}
        <SecureField ref={key} label={canvas ? a.canvasKey : a.githubKey} />
      </label>
      <p className={s.hint}>{canvas ? a.keyHint : `${a.githubHint} ${a.keyHint}`}</p>
      <div className={s.buttons}>
        <button type="button" className={s.primary} aria-disabled={busy || undefined} onClick={() => { void send(); }}>
          {a.connect}
        </button>
        {failed && taken && (
          <button type="button" className={s.small} onClick={paste}>
            {a.pasteNew}
          </button>
        )}
        <button type="button" className={s.quiet} onClick={onClose}>
          {copy.cancel}
        </button>
      </div>
      <Outcome
        call={call}
        extra={
          <>
            {local && <p className={s.error}>{local}</p>}
            {call.error && taken && <p className={s.hint}>{a.keyCleared}</p>}
          </>
        }
      />
    </div>
  );
}
