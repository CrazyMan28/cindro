/**
 * Accounts (P03): Google, GitHub and Canvas, one line each. A connected account opens to who can
 * use it (Core's grants, never the tick alone), Google's mail line, and under More: instant mail
 * and Disconnect. Keys go from their SecureField to Core once, at send, and are gone after.
 */
import { useRef, useState } from "react";
import { connected as copy } from "../../../copy/strings";
import type { Connection, Grants } from "../../../protocol/contractA/methods/connected";
import { useBotRows } from "../../../services/bots";
import {
  type Service,
  SERVICES,
  serviceOf,
  isHeld,
  untilDate,
  useAccounts,
  useCaller,
  useMailWatch,
  useRefetchConnected,
  useSetGrants,
} from "../../../services/connected";
import { useAskCindro } from "../../../services/settings";
import { SecureField, type SecureFieldHandle } from "../../../ui/SecureField";
import { Skeleton } from "../../../ui/Skeleton";
import { Section } from "../you/Section";
import * as s from "./connected.css";

const a = copy.accounts;
const nameOf = (id: string) => a.services[id] ?? id;
const scopeLabel = (scope: string) => a.scopes[scope] ?? scope;

export function AccountsSection() {
  const data = useAccounts();
  const refetch = useRefetchConnected();
  return (
    <Section row="accounts" title={a.title}>
      <Skeleton loading={!data} onRetry={() => { refetch("accounts"); }} lines={3}>
        {data && (
          <ul className={s.list} aria-label={a.title}>
            {SERVICES.map((id) => (
              <AccountRow key={id} service={id} conn={data.connections.find((c) => c.id === id)} grants={data.grants} scopes={data.scopes} />
            ))}
          </ul>
        )}
      </Skeleton>
    </Section>
  );
}

function AccountRow({ service, conn, grants, scopes }: { service: Service; conn: Connection | undefined; grants: Grants; scopes: string[] }) {
  const name = nameOf(service);
  const [open, setOpen] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const ask = useAskCindro();
  const status = conn ? (conn.account ? a.connectedAs(conn.account) : a.connectedNoName) : a.notConnected;
  const connect = () => {
    if (service === "google") ask(a.askGoogle);
    else setConnecting((c) => !c);
  };
  return (
    <li className={s.item}>
      <div className={s.itemHead}>
        <div className={s.itemText}>
          <h5 className={s.itemName}>{name}</h5>
          <span className={s.itemSub}>{status}</span>
          {conn && conn.status && conn.status !== "ok" && <span className={s.error}>{a.status(conn.status)}</span>}
        </div>
        {conn ? (
          <button type="button" className={s.small} aria-expanded={open} aria-label={open ? copy.closeThing(name) : copy.openThing(name)} onClick={() => { setOpen((o) => !o); }}>
            {open ? copy.close : copy.open}
          </button>
        ) : (
          <button type="button" className={s.small} aria-expanded={service === "google" ? undefined : connecting} aria-label={a.connectThing(name)} onClick={connect}>
            {a.connect}
          </button>
        )}
      </div>
      {conn && open && <AccountOpen service={service} name={name} conn={conn} grants={grants} scopes={scopes.filter((x) => serviceOf(x) === service)} />}
      {!conn && connecting && service === "github" && <GitHubForm onDone={() => { setConnecting(false); }} />}
      {!conn && connecting && service === "canvas" && <CanvasForm onDone={() => { setConnecting(false); }} />}
    </li>
  );
}

function AccountOpen({ service, name, conn, grants, scopes }: { service: Service; name: string; conn: Connection; grants: Grants; scopes: string[] }) {
  const [more, setMore] = useState(false);
  return (
    <div className={s.fold}>
      <WhoCanUse name={name} scopes={scopes} grants={grants} />
      {service === "google" && <MailLine />}
      <div className={s.buttons}>
        <button type="button" className={s.quiet} aria-expanded={more} aria-label={copy.moreFor(name)} onClick={() => { setMore((m) => !m); }}>
          {copy.more}
        </button>
      </div>
      {more && (
        <div className={s.fold}>
          {service === "google" && <InstantMail />}
          <Disconnect service={service} name={name} account={conn.account || name} />
        </div>
      )}
    </div>
  );
}

function WhoCanUse({ name, scopes, grants }: { name: string; scopes: string[]; grants: Grants }) {
  const bots = useBotRows();
  const call = useCaller();
  const setGrants = useSetGrants();
  const tick = async (bot: { id: string; name: string }, scope: string, on: boolean) => {
    const reason = on ? a.grantReason(bot.name, scopeLabel(scope)) : a.ungrantReason(bot.name, scopeLabel(scope));
    const r = await call.run(on ? "connector.grant" : "connector.ungrant", { bot: bot.id, scope }, { reason });
    if (r?.grants && !isHeld(r)) setGrants(r.grants);
  };
  return (
    <fieldset className={s.who}>
      <legend className={s.subhead}>{a.who(name)}</legend>
      {!bots || bots.length === 0 ? (
        <p className={s.hint}>{a.noBots}</p>
      ) : (
        bots.map((b) => (
          <fieldset key={b.id} className={s.whoBot}>
            <legend className={s.whoName}>{b.name}</legend>
            {scopes.map((scope) => {
              const has = (grants[b.id] ?? []).includes(scope);
              return (
                <label key={scope} className={s.tick}>
                  <input type="checkbox" className={s.tickBox} checked={has} disabled={call.busy} onChange={() => { void tick(b, scope, !has); }} />
                  {scopeLabel(scope)}
                </label>
              );
            })}
          </fieldset>
        ))
      )}
      {call.held && <p className={s.waiting} role="status">{copy.waiting}</p>}
      {call.error && <p className={s.error} role="status">{call.error}</p>}
    </fieldset>
  );
}

function MailLine() {
  const w = useMailWatch(true);
  if (!w) return null;
  return (
    <div className={s.itemText}>
      <p className={s.line}>{w.mode === "push" ? a.mailPush(untilDate(w.watch_expiry)) : a.mailPoll}</p>
      {w.error && <p className={s.error}>{w.error}</p>}
    </div>
  );
}

function InstantMail() {
  const w = useMailWatch(true);
  const call = useCaller();
  const refetch = useRefetchConnected();
  const [project, setProject] = useState("");
  if (!w) return null;
  const run = async () => {
    const r = w.mode === "push" ? await call.run("connector.google.watch.stop", {}) : await call.run("connector.google.watch.setup", { project: project.trim() });
    if (r) refetch("mail");
  };
  return (
    <div className={s.fold}>
      {w.mode !== "push" && (
        <label className={s.label}>
          {a.mailProject}
          <input className={s.input} value={project} onChange={(e) => { setProject(e.target.value); }} />
        </label>
      )}
      <div className={s.buttons}>
        <button type="button" className={s.small} disabled={call.busy || (w.mode !== "push" && !project.trim())} onClick={() => { void run(); }}>
          {w.mode === "push" ? a.mailOff : a.mailOn}
        </button>
      </div>
      {call.held && <p className={s.waiting} role="status">{copy.waiting}</p>}
      {call.error && <p className={s.error} role="status">{call.error}</p>}
    </div>
  );
}

function Disconnect({ service, name, account }: { service: Service; name: string; account: string }) {
  const [asking, setAsking] = useState(false);
  const call = useCaller();
  const refetch = useRefetchConnected();
  const go = async () => {
    const r = await call.run("connector.revoke", { id: service }, { reason: a.disconnect(name) });
    if (r && !isHeld(r)) refetch("accounts");
  };
  if (!asking) {
    return (
      <div className={s.buttons}>
        <button type="button" className={s.quiet} onClick={() => { setAsking(true); }}>
          {a.disconnect(name)}
        </button>
      </div>
    );
  }
  return (
    <div className={s.form}>
      <p className={s.line}>{a.disconnectWill(account)}</p>
      <div className={s.buttons}>
        <button type="button" className={s.danger} disabled={call.busy} onClick={() => { void go(); }}>
          {a.disconnectShort}
        </button>
        <button type="button" className={s.quiet} onClick={() => { setAsking(false); }}>
          {copy.cancel}
        </button>
      </div>
      {call.held && <p className={s.waiting} role="status">{copy.waiting}</p>}
      {call.error && <p className={s.error} role="status">{call.error}</p>}
    </div>
  );
}

function GitHubForm({ onDone }: { onDone: () => void }) {
  const key = useRef<SecureFieldHandle>(null);
  const [filled, setFilled] = useState(false);
  const call = useCaller();
  const refetch = useRefetchConnected();
  const name = nameOf("github");
  const send = async () => {
    const token = key.current?.take() ?? "";
    if (!token) return;
    const r = await call.run("connector.github.token.set", { token }, { secure: true, reason: a.connectReason(name) });
    if (!r) return;
    refetch("accounts");
    if (!isHeld(r)) onDone();
  };
  return (
    <fieldset className={s.form}>
      <legend className={s.legend}>{a.connectThing(name)}</legend>
      <label className={s.label}>
        {a.githubKey}
        <SecureField ref={key} label={a.githubKey} onShape={(sh) => { setFilled(sh.length > 0); }} />
      </label>
      <p className={s.hint}>{a.githubHint} {a.keyHint}</p>
      <div className={s.buttons}>
        <button type="button" className={s.primary} disabled={!filled || call.busy} onClick={() => { void send(); }}>
          {a.connect}
        </button>
        <button type="button" className={s.quiet} onClick={onDone}>
          {copy.cancel}
        </button>
      </div>
      {call.held && <p className={s.waiting} role="status">{copy.waiting}</p>}
      {call.error && <p className={s.error} role="status">{call.error}</p>}
    </fieldset>
  );
}

function CanvasForm({ onDone }: { onDone: () => void }) {
  const key = useRef<SecureFieldHandle>(null);
  const [filled, setFilled] = useState(false);
  const [address, setAddress] = useState("");
  const call = useCaller();
  const refetch = useRefetchConnected();
  const name = nameOf("canvas");
  const send = async () => {
    const token = key.current?.take() ?? "";
    if (!token || !address.trim()) return;
    const r = await call.run("connector.canvas.set", { base_url: address.trim(), token }, { secure: true, reason: a.connectReason(name) });
    if (!r) return;
    refetch("accounts");
    if (!isHeld(r)) onDone();
  };
  return (
    <fieldset className={s.form}>
      <legend className={s.legend}>{a.connectThing(name)}</legend>
      <label className={s.label}>
        {a.canvasAddress}
        <input type="url" className={s.input} aria-label={a.canvasAddress} value={address} onChange={(e) => { setAddress(e.target.value); }} />
      </label>
      <label className={s.label}>
        {a.canvasKey}
        <SecureField ref={key} label={a.canvasKey} onShape={(sh) => { setFilled(sh.length > 0); }} />
      </label>
      <p className={s.hint}>{a.keyHint}</p>
      <div className={s.buttons}>
        <button type="button" className={s.primary} disabled={!filled || !address.trim() || call.busy} onClick={() => { void send(); }}>
          {a.connect}
        </button>
        <button type="button" className={s.quiet} onClick={onDone}>
          {copy.cancel}
        </button>
      </div>
      {call.held && <p className={s.waiting} role="status">{copy.waiting}</p>}
      {call.error && <p className={s.error} role="status">{call.error}</p>}
    </fieldset>
  );
}
