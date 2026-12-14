/**
 * Tools & add-ons (P03): one line of counts and an Open. Open shows the tool connections (switch,
 * Test, Remove under More), Add a tool connection, the changed tools that need your OK, the
 * add-ons and Browse, and under More the rare ones: the brains' own tools, the tool gateway and
 * the old Google links. Core sends no event for these: each call reads its list again.
 */
import { useCallback, useRef, useState } from "react";
import { connected as root } from "../../../copy/strings";
import type { AddOn, ToolServer } from "../../../protocol/contractA/methods/connected";
import {
  heldAsk,
  isHeld,
  useAddOns,
  useApprovalOutcome,
  useBrainTools,
  useCaller,
  useChangedTools,
  useGateway,
  useIsPhone,
  useOldLinks,
  useRefetchConnected,
  useTools,
  useUndoToast,
  whereItRuns,
} from "../../../services/connected";
import { SecureField, type SecureFieldHandle } from "../../../ui/SecureField";
import { Segmented } from "../../../ui/Segmented";
import { Skeleton } from "../../../ui/Skeleton";
import { Section } from "../you/Section";
import * as s from "./connected.css";

const t = root.tools;

export function ToolsSection() {
  const servers = useTools();
  const addOns = useAddOns();
  const changed = useChangedTools();
  const refetch = useRefetchConnected();
  const [open, setOpen] = useState(false);
  const ready = servers && addOns && changed;
  return (
    <Section row="tools" title={t.title}>
      <Skeleton loading={!ready} onRetry={() => { refetch(); }} lines={1}>
        {ready && (
          <div className={s.itemHead}>
            <p className={s.line}>{t.summary(servers.filter((x) => !x.builtin).length, addOns.filter((x) => x.installed).length, changed.length)}</p>
            <button type="button" className={s.small} aria-expanded={open} aria-label={open ? root.closeThing(t.title) : root.openThing(t.title)} onClick={() => { setOpen((o) => !o); }}>
              {open ? root.close : root.open}
            </button>
          </div>
        )}
      </Skeleton>
      {ready && open && (
        <div className={s.fold}>
          <ToolList servers={servers} />
          <AddTool />
          <ChangedTools servers={servers} />
          <AddOns addOns={addOns} />
          <MoreTools />
        </div>
      )}
    </Section>
  );
}

// ------------------------------------------------------------------ tool connections

function ToolList({ servers }: { servers: ToolServer[] }) {
  if (servers.length === 0) return <p className={s.hint}>{t.noConnections}</p>;
  return (
    <ul className={s.list} aria-label={t.connections}>
      {servers.map((x) => <ToolRow key={x.id} server={x} />)}
    </ul>
  );
}

function ToolRow({ server }: { server: ToolServer }) {
  const name = server.name || server.id;
  const call = useCaller();
  const test = useCaller();
  const refetch = useRefetchConnected();
  const undo = useUndoToast();
  const [result, setResult] = useState<{ ok: boolean; text: string } | undefined>(undefined);
  const [more, setMore] = useState(false);
  const [asking, setAsking] = useState(false);

  const toggle = async () => {
    const r = await call.run("mcp.set_enabled", { id: server.id, enabled: !server.enabled });
    if (r) refetch("tools");
  };
  const runTest = async () => {
    setResult(undefined);
    const r = await test.run("mcp.test", { id: server.id });
    if (r) setResult(r.ok ? { ok: true, text: t.works(r.tools_count) } : { ok: false, text: r.error ?? "" });
  };
  const remove = async () => {
    const r = await call.run("mcp.remove", { id: server.id });
    if (!r) return;
    refetch("tools");
    if (isHeld(r)) return;
    if (server.has_token) return;
    undo(
      t.removed(name),
      {
        method: "mcp.add",
        params: { name, transport: server.transport === "stdio" ? "stdio" : "http", endpoint: server.endpoint, enabled: server.enabled, risk: server.risk },
        opts: { reason: t.addReason },
      },
      () => { refetch("tools"); },
    );
  };

  return (
    <li className={s.item}>
      <div className={s.itemHead}>
        <div className={s.itemText}>
          <span className={s.itemName}>{name}</span>
          <span className={s.itemSub}>{whereItRuns(server.transport, server.endpoint)}</span>
        </div>
        <div className={s.buttons}>
          <button type="button" className={s.small} aria-label={t.testThing(name)} disabled={test.busy} onClick={() => { void runTest(); }}>
            {test.busy ? t.testing : t.test}
          </button>
          {!server.builtin && (
            <button type="button" className={s.quiet} aria-expanded={more} aria-label={root.moreFor(name)} onClick={() => { setMore((m) => !m); }}>
              {root.more}
            </button>
          )}
          <button type="button" role="switch" aria-checked={server.enabled} aria-label={name} className={s.switchTrack} disabled={call.busy} onClick={() => { void toggle(); }}>
            <span className={s.switchKnob} />
          </button>
        </div>
      </div>
      {result && <p className={result.ok ? s.good : s.error} role="status">{result.text}</p>}
      {test.error && <p className={s.error} role="status">{test.error}</p>}
      {more && !asking && (
        <div className={s.buttons}>
          <button
            type="button"
            className={s.quiet}
            disabled={call.busy}
            onClick={() => {
              if (server.has_token) setAsking(true);
              else void remove();
            }}
          >
            {t.removeThing(name)}
          </button>
        </div>
      )}
      {asking && (
        <div className={s.form}>
          <p className={s.line}>{t.removeWill(name)}</p>
          <div className={s.buttons}>
            <button type="button" className={s.danger} disabled={call.busy} onClick={() => { void remove(); }}>
              {t.remove}
            </button>
            <button type="button" className={s.quiet} onClick={() => { setAsking(false); }}>
              {root.cancel}
            </button>
          </div>
        </div>
      )}
      {call.held && <p className={s.waiting} role="status">{root.waiting}</p>}
      {call.error && <p className={s.error} role="status">{call.error}</p>}
    </li>
  );
}

type Where = "stdio" | "http";

function AddTool() {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <div className={s.buttons}>
        <button type="button" className={s.small} onClick={() => { setOpen(true); }}>
          {t.add}
        </button>
      </div>
    );
  }
  return <AddToolForm onDone={() => { setOpen(false); }} />;
}

function AddToolForm({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState("");
  const [where, setWhere] = useState<Where>("stdio");
  const [endpoint, setEndpoint] = useState("");
  const [ask, setAsk] = useState<{ id: string; reason: string } | undefined>(undefined);
  const key = useRef<SecureFieldHandle>(null);
  const call = useCaller();
  const refetch = useRefetchConnected();
  const allowed = useCallback(() => {
    refetch("tools");
    onDone();
  }, [refetch, onDone]);
  const outcome = useApprovalOutcome(ask?.id, allowed);

  const add = async () => {
    const token = where === "http" ? (key.current?.take() ?? "") : "";
    setAsk(undefined);
    const r = await call.run(
      "mcp.add",
      { name: name.trim(), transport: where, endpoint: endpoint.trim(), ...(token ? { token } : {}) },
      { reason: t.addReason, secure: token !== "" },
    );
    if (!r) return;
    const held = heldAsk(r);
    if (held) {
      setAsk(held);
      return;
    }
    refetch("tools");
    onDone();
  };

  return (
    <fieldset className={s.form}>
      <legend className={s.legend}>{t.newOne}</legend>
      <label className={s.label}>
        {t.name}
        <input className={s.input} aria-label={t.name} value={name} onChange={(e) => { setName(e.target.value); }} />
      </label>
      <Segmented<Where>
        label={t.where}
        options={[{ id: "stdio", label: t.here }, { id: "http", label: t.web }]}
        value={where}
        onChange={(w) => { setWhere(w); setEndpoint(""); }}
      />
      {where === "stdio" ? (
        <label className={s.label}>
          {t.command}
          <input className={s.input} aria-label={t.command} value={endpoint} spellCheck={false} onChange={(e) => { setEndpoint(e.target.value); }} />
          <span className={s.hint}>{t.commandHint}</span>
        </label>
      ) : (
        <>
          <label className={s.label}>
            {t.address}
            <input type="url" className={s.input} aria-label={t.address} value={endpoint} spellCheck={false} onChange={(e) => { setEndpoint(e.target.value); }} />
          </label>
          <label className={s.label}>
            {t.key}
            <SecureField ref={key} label={t.key} />
          </label>
        </>
      )}
      <div className={s.buttons}>
        <button type="button" className={s.primary} disabled={!name.trim() || !endpoint.trim() || call.busy} onClick={() => { void add(); }}>
          {t.addButton}
        </button>
        <button type="button" className={s.quiet} onClick={onDone}>
          {root.cancel}
        </button>
      </div>
      {ask && ask.reason && <p className={s.line}>{ask.reason}</p>}
      {ask && !outcome && <p className={s.waiting} role="status">{root.waiting}</p>}
      {outcome && !outcome.allowed && <p className={s.error} role="status">{t.saidNo}</p>}
      {outcome?.error && <p className={s.error} role="status">{outcome.error}</p>}
      {call.error && <p className={s.error} role="status">{call.error}</p>}
    </fieldset>
  );
}

// ------------------------------------------------------------------ changed tools

function ChangedTools({ servers }: { servers: ToolServer[] }) {
  const changed = useChangedTools();
  if (!changed || changed.length === 0) return null;
  const nameOf = (id: string) => servers.find((x) => x.id === id)?.name ?? id;
  return (
    <div className={s.fold}>
      <h5 className={s.subhead}>{t.changed}</h5>
      <ul className={s.list} aria-label={t.changed}>
        {changed.map((c) => <ChangedRow key={`${c.serverId}/${c.tool}`} serverId={c.serverId} server={nameOf(c.serverId)} tool={c.tool} reason={c.reason} />)}
      </ul>
    </div>
  );
}

function ChangedRow({ serverId, server, tool, reason }: { serverId: string; server: string; tool: string; reason: string }) {
  const call = useCaller();
  const refetch = useRefetchConnected();
  const allow = async () => {
    const r = await call.run("mcp.pins.approve", { server_id: serverId, tool }, { reason: t.allowThing(tool, server) });
    if (r && !isHeld(r)) refetch("pins");
  };
  return (
    <li className={s.item}>
      <div className={s.itemHead}>
        <div className={s.itemText}>
          <span className={s.itemName}>{t.changedItem(server, tool)}</span>
          {reason && <span className={s.itemSub}>{reason}</span>}
        </div>
        <button type="button" className={s.small} aria-label={t.allowThing(tool, server)} disabled={call.busy} onClick={() => { void allow(); }}>
          {t.allow}
        </button>
      </div>
      {call.held && <p className={s.waiting} role="status">{root.waiting}</p>}
      {call.error && <p className={s.error} role="status">{call.error}</p>}
    </li>
  );
}

// ------------------------------------------------------------------ add-ons

const mayUse = (a: AddOn) => a.permissions.map((p) => t.permissions[p] ?? p).join(", ");

function AddOns({ addOns }: { addOns: AddOn[] }) {
  const [browse, setBrowse] = useState(false);
  const installed = addOns.filter((a) => a.installed);
  const rest = addOns.filter((a) => !a.installed);
  return (
    <div className={s.fold}>
      <h5 className={s.subhead}>{t.addOns}</h5>
      {installed.length === 0 ? (
        <p className={s.hint}>{t.noAddOns}</p>
      ) : (
        <ul className={s.list} aria-label={t.addOns}>
          {installed.map((a) => <AddOnRow key={a.id} addOn={a} />)}
        </ul>
      )}
      <div className={s.buttons}>
        <button type="button" className={s.small} aria-expanded={browse} onClick={() => { setBrowse((b) => !b); }}>
          {t.browse}
        </button>
      </div>
      {browse &&
        (rest.length === 0 ? (
          <p className={s.hint}>{t.nothingMore}</p>
        ) : (
          <ul className={s.list} aria-label={t.moreAddOns}>
            {rest.map((a) => <AddOnOffer key={a.id} addOn={a} />)}
          </ul>
        ))}
    </div>
  );
}

function AddOnRow({ addOn }: { addOn: AddOn }) {
  const name = addOn.name || addOn.id;
  const call = useCaller();
  const refetch = useRefetchConnected();
  const [more, setMore] = useState(false);
  const toggle = async () => {
    const r = await call.run("plugins.set_enabled", { id: addOn.id, enabled: !addOn.enabled });
    if (r) refetch("addons");
  };
  const remove = async () => {
    const r = await call.run("plugins.remove", { id: addOn.id });
    if (r) refetch("addons");
  };
  return (
    <li className={s.item}>
      <div className={s.itemHead}>
        <div className={s.itemText}>
          <span className={s.itemName}>{name}</span>
          {addOn.description && <span className={s.itemSub}>{addOn.description}</span>}
        </div>
        <div className={s.buttons}>
          <button type="button" className={s.quiet} aria-expanded={more} aria-label={root.moreFor(name)} onClick={() => { setMore((m) => !m); }}>
            {root.more}
          </button>
          <button type="button" role="switch" aria-checked={addOn.enabled} aria-label={name} className={s.switchTrack} disabled={call.busy} onClick={() => { void toggle(); }}>
            <span className={s.switchKnob} />
          </button>
        </div>
      </div>
      {more && (
        <div className={s.buttons}>
          <button type="button" className={s.quiet} disabled={call.busy} onClick={() => { void remove(); }}>
            {t.removeThing(name)}
          </button>
        </div>
      )}
      {call.held && <p className={s.waiting} role="status">{root.waiting}</p>}
      {call.error && <p className={s.error} role="status">{call.error}</p>}
    </li>
  );
}

function AddOnOffer({ addOn }: { addOn: AddOn }) {
  const name = addOn.name || addOn.id;
  const call = useCaller();
  const refetch = useRefetchConnected();
  const [ask, setAsk] = useState<string | undefined>(undefined);
  const allowed = useCallback(() => { refetch("addons"); }, [refetch]);
  const outcome = useApprovalOutcome(ask, allowed);
  const install = async () => {
    setAsk(undefined);
    const r = await call.run("plugins.install", { id: addOn.id }, { reason: t.installReason(name) });
    if (!r) return;
    const held = heldAsk(r);
    if (held) setAsk(held.id);
    else refetch("addons");
  };
  const uses = mayUse(addOn);
  return (
    <li className={s.item}>
      <div className={s.itemHead}>
        <div className={s.itemText}>
          <span className={s.itemName}>{name}</span>
          {addOn.author && <span className={s.itemSub}>{t.by(addOn.author)}</span>}
          {addOn.description && <span className={s.itemSub}>{addOn.description}</span>}
        </div>
        <button type="button" className={s.small} aria-label={t.installThing(name)} disabled={call.busy || ask !== undefined} onClick={() => { void install(); }}>
          {t.install}
        </button>
      </div>
      <div className={s.buttons}>
        <span className={addOn.verified ? s.badgeGood : s.badge}>{addOn.verified ? t.checked : t.notChecked}</span>
        {uses && <span className={s.itemSub}>{t.mayUse(uses)}</span>}
      </div>
      {ask !== undefined && !outcome && <p className={s.waiting} role="status">{root.waiting}</p>}
      {outcome && !outcome.allowed && <p className={s.error} role="status">{t.saidNo}</p>}
      {outcome?.error && <p className={s.error} role="status">{outcome.error}</p>}
      {call.error && <p className={s.error} role="status">{call.error}</p>}
    </li>
  );
}

// ------------------------------------------------------------------ the rare ones, under More

function MoreTools() {
  const [open, setOpen] = useState(false);
  return (
    <div className={s.fold}>
      <div className={s.buttons}>
        <button type="button" className={s.quiet} aria-expanded={open} aria-label={root.moreFor(t.title)} onClick={() => { setOpen((o) => !o); }}>
          {root.more}
        </button>
      </div>
      {open && <MoreToolsOpen />}
    </div>
  );
}

function MoreToolsOpen() {
  const phone = useIsPhone();
  const gateway = useGateway(true);
  return (
    <div className={s.fold}>
      {!phone && <BrainTools />}
      {gateway && <p className={s.line}>{gateway.port > 0 ? t.gateway(gateway.port, gateway.sessions) : t.gatewayOff}</p>}
      {!phone && <OldLinks />}
    </div>
  );
}

function BrainTools() {
  const tools = useBrainTools(true);
  const call = useCaller();
  const refetch = useRefetchConnected();
  if (!tools || tools.length === 0) return null;
  const toggle = async (brain: string, name: string, enabled: boolean) => {
    const r = await call.run("mcp.cli_set_enabled", { brain, name, enabled });
    if (r) refetch("brainTools");
  };
  return (
    <div className={s.fold}>
      <h5 className={s.subhead}>{t.brainTools}</h5>
      <p className={s.hint}>{t.brainToolsHint}</p>
      <ul className={s.list} aria-label={t.brainTools}>
        {tools.map((b) => {
          const label = t.brainTool(t.brains[b.brain] ?? b.brain, b.name);
          return (
            <li key={`${b.brain}/${b.name}`} className={s.item}>
              <div className={s.itemHead}>
                <span className={s.itemName}>{label}</span>
                <button type="button" role="switch" aria-checked={b.enabled} aria-label={label} className={s.switchTrack} disabled={call.busy} onClick={() => { void toggle(b.brain, b.name, !b.enabled); }}>
                  <span className={s.switchKnob} />
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {call.held && <p className={s.waiting} role="status">{root.waiting}</p>}
      {call.error && <p className={s.error} role="status">{call.error}</p>}
    </div>
  );
}

function OldLinks() {
  const links = useOldLinks(true);
  const call = useCaller();
  const refetch = useRefetchConnected();
  if (!links || links.length === 0) return null;
  const remove = async (service: string) => {
    const r = await call.run("connectors.remove", { service });
    if (r) refetch("oldLinks");
  };
  return (
    <div className={s.fold}>
      <h5 className={s.subhead}>{t.oldLinks}</h5>
      <p className={s.hint}>{t.oldLinksHint}</p>
      <ul className={s.list} aria-label={t.oldLinks}>
        {links.map((l) => {
          const service = t.oldServices[l.service] ?? l.service;
          return (
            <li key={l.id} className={s.item}>
              <div className={s.itemHead}>
                <span className={s.itemName}>{t.oldLink(service)}</span>
                <button type="button" className={s.quiet} aria-label={t.removeOld(service)} disabled={call.busy} onClick={() => { void remove(l.service); }}>
                  {t.remove}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {call.error && <p className={s.error} role="status">{call.error}</p>}
    </div>
  );
}
