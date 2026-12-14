/**
 * Tools & add-ons (P03): one line of counts, a chip when tools need your OK, and Open. Open shows,
 * in order: the changed tools that need your OK, the tool connections (a switch and one ⋯ each;
 * Test and Remove under it) with Add, the add-ons and Browse, and — not on a phone, where Core
 * doesn't route them — More: the brains' own tools, tool sharing and the old Google links.
 * Core sends no event for these lists: each change reads its list again.
 */
import { motion as m } from "motion/react";
import { useEffect, useId, useRef, useState } from "react";
import { connected as root } from "../../../copy/strings";
import type { AddOn, BrainTool, ToolServer } from "../../../protocol/contractA/methods/connected";
import { growFrom, motion, ms, reduced } from "../../../design/motion";
import { useDetail } from "../../../services/chat";
import {
  type ChangedTool,
  addressOk,
  heldAsk,
  permissionsLine,
  plainText,
  useAddOns,
  useBrainTools,
  useChangedTools,
  useGateway,
  useHeldCall,
  useIsPhone,
  useOldLinks,
  useRefetchConnected,
  useAskWords,
  useTools,
  useUndoToast,
  useWaitingWords,
  whereItRuns,
} from "../../../services/connected";
import { SecureField, type SecureFieldHandle } from "../../../ui/SecureField";
import { Segmented } from "../../../ui/Segmented";
import { Skeleton } from "../../../ui/Skeleton";
import { useReducedMotion } from "../../../shell/useReducedMotion";
import { Toggle3 } from "../../../ui/Toggle3";
import { Section } from "../you/Section";
import * as s from "./connected.css";
import { Fold } from "./Fold";
import { Outcome } from "./parts";
import { moveRows } from "./rows";

const t = root.tools;

export function ToolsSection() {
  const servers = useTools();
  const addOns = useAddOns();
  const changed = useChangedTools();
  const phone = useIsPhone();
  const refetch = useRefetchConnected();
  const [open, setOpen] = useState(false);
  const ready = servers && addOns;
  const needs = changed?.length ?? 0;
  return (
    <Section row="tools" title={t.title}>
      <Skeleton loading={!ready} onRetry={() => { refetch(); }} lines={1}>
        {ready && (
          <div className={s.itemHead}>
            <div className={s.itemText}>
              <p className={s.line}>{t.summary(servers.length, addOns.filter((x) => x.installed).length)}</p>
              {needs > 0 && <span className={s.badgeNeeds}>{t.needOk(needs)}</span>}
            </div>
            <button type="button" className={s.small} aria-expanded={open} aria-label={open ? root.closeThing(t.title) : root.openThing(t.title)} onClick={() => { setOpen((o) => !o); }}>
              {open ? root.close : root.open}
            </button>
          </div>
        )}
      </Skeleton>
      {ready && (
        <Fold open={open} className={s.groups}>
          {changed && changed.length > 0 && <ChangedTools changed={changed} />}
          <ToolConnections servers={servers} />
          <AddOns addOns={addOns} />
          {!phone && <MoreTools />}
        </Fold>
      )}
    </Section>
  );
}

// ------------------------------------------------------------------ changed tools

function ChangedTools({ changed }: { changed: ChangedTool[] }) {
  const headId = useId();
  return (
    <div className={s.group}>
      <h5 id={headId} className={s.subheadNeeds}>{t.changed}</h5>
      <ul className={s.list} aria-label={t.changed} onKeyDown={moveRows}>
        {changed.map((c) => <ChangedRow key={`${c.serverId}/${c.tool}`} item={c} />)}
      </ul>
    </div>
  );
}

function ChangedRow({ item }: { item: ChangedTool }) {
  const refetch = useRefetchConnected();
  const call = useHeldCall();
  const allow = async () => {
    if (call.busy || call.waiting) return;
    const r = await call.run("mcp.pins.approve", { server_id: item.serverId, tool: item.tool }, { reason: t.allowThing(item.label, item.server) });
    if (r && !heldAsk(r)) refetch("pins");
  };
  return (
    <li className={s.itemNeeds}>
      <div className={s.itemHead}>
        <div className={s.itemText}>
          <span className={s.itemName}>{t.changedItem(item.server, item.label)}</span>
          <span className={s.itemSubNeeds}>{item.isNew ? t.newTool(item.server) : t.changedTool}</span>
        </div>
        <button type="button" data-head className={s.primary} aria-label={t.allowThing(item.label, item.server)} aria-disabled={call.busy || call.waiting !== undefined || undefined} onClick={() => { void allow(); }}>
          {t.allow}
        </button>
      </div>
      <Outcome call={call} />
    </li>
  );
}

// ------------------------------------------------------------------ tool connections

function ToolConnections({ servers }: { servers: ToolServer[] }) {
  const headId = useId();
  const [detail] = useDetail("connected");
  return (
    <div className={s.group}>
      <h5 id={headId} className={s.subhead}>{t.connections}</h5>
      {servers.length === 0 ? (
        <p className={s.hint}>{t.noConnections}</p>
      ) : (
        <ul className={s.list} aria-label={t.connections} onKeyDown={moveRows}>
          {servers.map((x) => <ToolRow key={x.id} server={x} detailed={detail === "detailed"} />)}
        </ul>
      )}
      <AddTool />
    </div>
  );
}

/** A switch, or for a row that only Cindro changes, its name alone. */
function RowName({ name, value, busy, onChange }: { name: string; value: "on" | "off" | "pending" | undefined; busy: boolean; onChange: (on: boolean) => void }) {
  const words = useWaitingWords();
  if (value === undefined) return <span className={s.itemName}>{name}</span>;
  return <Toggle3 label={name} value={value} busy={busy} waiting={words} onChange={onChange} />;
}

function ToolRow({ server, detailed }: { server: ToolServer; detailed: boolean }) {
  const name = plainText(server.name || server.id);
  const where = whereItRuns(server);
  const refetch = useRefetchConnected();
  const undo = useUndoToast();
  const flip = useHeldCall();
  const test = useHeldCall();
  const remove = useHeldCall();
  const [more, setMore] = useState(false);
  const [asking, setAsking] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; count: number; error: string } | undefined>(undefined);
  const [back, setBack] = useState(false);
  const removeButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const ask = useAskWords();
  const still = useReducedMotion();
  useEffect(() => {
    if (asking) cancelButton.current?.focus();
    else if (back) removeButton.current?.focus();
  }, [asking, back]);
  // "Works" is a moment, not a state: it goes after a while (MOTION §3.11).
  useEffect(() => {
    if (!result?.ok) return;
    const id = setTimeout(() => { setResult(undefined); }, ms("doneHold"));
    return () => { clearTimeout(id); };
  }, [result]);
  const switchable = !server.builtin || detailed;
  const value = flip.waiting ? "pending" : server.enabled ? "on" : "off";
  const setOn = async (on: boolean) => {
    const r = await flip.run("mcp.set_enabled", { id: server.id, enabled: on }, { reason: on ? t.turnOn(name) : t.turnOff(name) });
    if (r && !heldAsk(r)) refetch("tools");
  };
  const runTest = async () => {
    if (test.busy) return;
    setResult(undefined);
    const r = await test.run("mcp.test", { id: server.id });
    if (r) setResult({ ok: r.ok, count: r.tools_count, error: r.error ?? "" });
  };
  const drop = async () => {
    if (remove.busy || remove.waiting) return;
    const r = await remove.run("mcp.remove", { id: server.id }, { reason: t.removeThing(name) });
    if (!r) return;
    refetch("tools");
    if (server.has_token) return;
    const transport = server.transport === "stdio" ? "stdio" : "http";
    undo(t.removed(name), "mcp.add", { name: server.name || server.id, transport, endpoint: server.endpoint, enabled: server.enabled, risk: server.risk }, { reason: t.addReason(name) });
  };
  return (
    <li className={s.item}>
      <div className={s.toolRow}>
        <div className={s.itemText}>
          <RowName name={name} value={switchable ? value : undefined} busy={flip.busy} onChange={(on) => { void setOn(on); }} />
          <span className={s.clip} title={detailed ? server.endpoint : where}>{detailed ? `${where} · ${server.endpoint}` : where}</span>
        </div>
        <button type="button" data-head className={s.moreButton} aria-expanded={more} aria-label={more ? root.lessFor(name) : root.moreFor(name)} onClick={() => { setMore((m) => !m); setAsking(false); }}>
          ⋯
        </button>
      </div>
      <Outcome call={flip} switchSays />
      <Fold open={more}>
        <div className={s.buttons}>
          <button type="button" className={s.small} aria-disabled={test.busy || undefined} aria-label={result ? t.testAgainThing(name) : t.testThing(name)} onClick={() => { void runTest(); }}>
            {test.busy ? t.testing : result ? t.testAgain : t.test}
          </button>
          {!server.builtin && !asking && (
            <button ref={removeButton} type="button" className={s.quiet} aria-label={t.removeThing(name)} onClick={() => { if (server.has_token) { setBack(false); setAsking(true); } else void drop(); }}>
              {t.remove}
            </button>
          )}
        </div>
        {result?.ok && (
          <m.span className={s.badgeGood} initial={still ? { opacity: 0 } : growFrom} animate={{ opacity: 1, scale: 1 }} transition={reduced(motion.land, still)}>
            {t.works(result.count)}
          </m.span>
        )}
        {result && !result.ok && <p className={s.error}>{t.noAnswer}</p>}
        {result && !result.ok && detailed && result.error && <p className={s.hint}>{plainText(result.error)}</p>}
        {result && !result.ok && (
          <div className={s.buttons}>
            <button type="button" className={s.quiet} aria-label={t.askFixThing(name)} onClick={() => { ask(t.askFixWords(name)); }}>
              {t.askFix}
            </button>
          </div>
        )}
        <Outcome call={test} />
        {asking && (
          <div className={s.form}>
            <p className={s.line}>{t.removeWill(name)}</p>
            <div className={s.buttons}>
              <button type="button" className={s.danger} aria-disabled={remove.busy || undefined} onClick={() => { void drop(); }}>
                {t.remove}
              </button>
              <button ref={cancelButton} type="button" className={s.quiet} onClick={() => { setAsking(false); setBack(true); }}>
                {root.cancel}
              </button>
            </div>
          </div>
        )}
        <Outcome call={remove} />
      </Fold>
    </li>
  );
}

type Where = "stdio" | "http";

function AddTool() {
  const [open, setOpen] = useState(false);
  const [back, setBack] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open && back) opener.current?.focus();
  }, [open, back]);
  const close = () => {
    setOpen(false);
    setBack(true);
  };
  return (
    <>
      {!open && (
        <div className={s.buttons}>
          <button ref={opener} type="button" className={s.small} aria-expanded={false} onClick={() => { setBack(false); setOpen(true); }}>
            {t.add}
          </button>
        </div>
      )}
      <Fold open={open}>
        <AddForm onClose={close} />
      </Fold>
    </>
  );
}

function AddForm({ onClose }: { onClose: () => void }) {
  const titleId = useId();
  const hintId = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const key = useRef<SecureFieldHandle>(null);
  const refetch = useRefetchConnected();
  const call = useHeldCall(onClose);
  const [name, setName] = useState("");
  const [where, setWhere] = useState<Where>("stdio");
  const [endpoint, setEndpoint] = useState("");
  const [local, setLocal] = useState<string | undefined>(undefined);
  useEffect(() => {
    nameRef.current?.focus();
  }, []);
  const busy = call.busy || call.waiting !== undefined;
  const send = async () => {
    if (busy) return;
    setLocal(undefined);
    const n = name.trim();
    const e = endpoint.trim();
    if (!n) {
      nameRef.current?.focus();
      return;
    }
    if (!e) return;
    if (where === "http" && !addressOk(e)) {
      setLocal(root.httpsOnly);
      return;
    }
    const token = where === "http" ? (key.current?.take() ?? "") : "";
    const r = await call.run(
      "mcp.add",
      { name: n, transport: where, endpoint: e, ...(token ? { token } : {}) },
      { reason: t.addReason(n), ...(token ? { secure: true } : {}) },
    );
    if (!r) return;
    refetch("tools");
    if (!heldAsk(r)) onClose();
  };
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
      <h5 id={titleId} className={s.formTitle}>{t.newOne}</h5>
      <label className={s.label}>
        {t.name}
        <input ref={nameRef} className={s.input} value={name} onChange={(e) => { setName(e.target.value); }} />
      </label>
      <Segmented<Where>
        label={t.where}
        options={[
          { id: "stdio", label: t.here },
          { id: "http", label: t.web },
        ]}
        value={where}
        onChange={(w) => { setWhere(w); setLocal(undefined); }}
      />
      {where === "stdio" ? (
        <>
          <label className={s.label}>
            {t.command}
            <input className={s.input} aria-describedby={hintId} value={endpoint} onChange={(e) => { setEndpoint(e.target.value); }} />
          </label>
          <p id={hintId} className={s.hint}>
            {t.commandHint} <span className={s.mono}>{t.commandExample}</span>
          </p>
        </>
      ) : (
        <>
          <label className={s.label}>
            {t.address}
            <input type="url" className={s.input} value={endpoint} onChange={(e) => { setEndpoint(e.target.value); }} />
          </label>
          <label className={s.label}>
            {t.key}
            <SecureField ref={key} label={t.key} />
          </label>
        </>
      )}
      <div className={s.buttons}>
        <button type="button" className={s.primary} aria-disabled={busy || undefined} onClick={() => { void send(); }}>
          {t.addButton}
        </button>
        <button type="button" className={s.quiet} onClick={onClose}>
          {root.cancel}
        </button>
      </div>
      <Outcome call={call} saidNo={t.notAdded} extra={local && <p className={s.error}>{local}</p>} />
    </div>
  );
}

// ------------------------------------------------------------------ add-ons

function AddOns({ addOns }: { addOns: AddOn[] }) {
  const headId = useId();
  const [browse, setBrowse] = useState(false);
  const installed = addOns.filter((x) => x.installed);
  const offers = addOns.filter((x) => !x.installed);
  return (
    <div className={s.group}>
      <h5 id={headId} className={s.subhead}>{t.addOns}</h5>
      {installed.length === 0 ? (
        <p className={s.hint}>{t.noAddOns}</p>
      ) : (
        <ul className={s.list} aria-label={t.addOns} onKeyDown={moveRows}>
          {installed.map((x) => <AddOnRow key={x.id} addOn={x} />)}
        </ul>
      )}
      <div className={s.buttons}>
        <button type="button" className={s.small} aria-expanded={browse} onClick={() => { setBrowse((b) => !b); }}>
          {browse ? t.hideBrowse : t.browse}
        </button>
      </div>
      <Fold open={browse}>
        {offers.length === 0 ? (
          <p className={s.hint}>{t.nothingMore}</p>
        ) : (
          <ul className={s.list} aria-label={t.moreAddOns} onKeyDown={moveRows}>
            {offers.map((x) => <OfferRow key={x.id} addOn={x} />)}
          </ul>
        )}
      </Fold>
    </div>
  );
}

function AddOnRow({ addOn }: { addOn: AddOn }) {
  const name = plainText(addOn.name || addOn.id);
  const about = plainText(addOn.description);
  const refetch = useRefetchConnected();
  const undo = useUndoToast();
  const flip = useHeldCall();
  const remove = useHeldCall();
  const [more, setMore] = useState(false);
  const setOn = async (on: boolean) => {
    const r = await flip.run("plugins.set_enabled", { id: addOn.id, enabled: on }, { reason: on ? t.turnOn(name) : t.turnOff(name) });
    if (r && !heldAsk(r)) refetch("addons");
  };
  const drop = async () => {
    if (remove.busy) return;
    const r = await remove.run("plugins.remove", { id: addOn.id }, { reason: t.removeThing(name) });
    if (!r) return;
    refetch();
    undo(t.removedAddOn(name), "plugins.install", { id: addOn.id }, { reason: t.installReason(name) });
  };
  return (
    <li className={s.item}>
      <div className={s.toolRow}>
        <div className={s.itemText}>
          <RowName name={name} value={flip.waiting ? "pending" : addOn.enabled ? "on" : "off"} busy={flip.busy} onChange={(on) => { void setOn(on); }} />
          {about && <span className={s.clip} title={about}>{about}</span>}
        </div>
        <button type="button" data-head className={s.moreButton} aria-expanded={more} aria-label={more ? root.lessFor(name) : root.moreFor(name)} onClick={() => { setMore((m) => !m); }}>
          ⋯
        </button>
      </div>
      <Outcome call={flip} switchSays />
      <Fold open={more}>
        {addOn.permissions.length > 0 && <p className={s.hint}>{t.mayUse(permissionsLine(addOn.permissions))}</p>}
        <div className={s.buttons}>
          <button type="button" className={s.quiet} aria-label={t.removeThing(name)} aria-disabled={remove.busy || undefined} onClick={() => { void drop(); }}>
            {t.remove}
          </button>
        </div>
        <Outcome call={remove} />
      </Fold>
    </li>
  );
}

function OfferRow({ addOn }: { addOn: AddOn }) {
  const name = plainText(addOn.name || addOn.id);
  const refetch = useRefetchConnected();
  const call = useHeldCall();
  const busy = call.busy || call.waiting !== undefined;
  const install = async () => {
    if (busy) return;
    const r = await call.run("plugins.install", { id: addOn.id }, { reason: t.installReason(name) });
    if (r && !heldAsk(r)) refetch();
  };
  return (
    <li className={s.item}>
      <div className={s.itemHead}>
        <div className={s.itemText}>
          <span className={s.itemName}>{name}</span>
          {addOn.author && <span className={s.itemSub}>{t.by(plainText(addOn.author))}</span>}
        </div>
        <button type="button" data-head className={s.small} aria-label={t.installThing(name)} aria-disabled={busy || undefined} onClick={() => { void install(); }}>
          {t.install}
        </button>
      </div>
      {addOn.description && <p className={s.line}>{plainText(addOn.description)}</p>}
      <div className={s.buttons}>
        <span className={addOn.verified ? s.badgeGood : s.badgeWarn}>{addOn.verified ? t.checked : t.notChecked}</span>
      </div>
      {addOn.permissions.length > 0 && <p className={s.hint}>{t.mayUse(permissionsLine(addOn.permissions))}</p>}
      <Outcome call={call} />
    </li>
  );
}

// ------------------------------------------------------------------ More: the rare ones

function MoreTools() {
  const [open, setOpen] = useState(false);
  return (
    <div className={s.group}>
      <div className={s.buttons}>
        <button type="button" className={s.quietStart} aria-expanded={open} onClick={() => { setOpen((o) => !o); }}>
          {open ? t.lessSettings : t.moreSettings}
        </button>
      </div>
      <Fold open={open} className={s.groups}>
        <BrainTools />
        <Sharing />
        <OldLinks />
      </Fold>
    </div>
  );
}

function BrainTools() {
  const tools = useBrainTools(true);
  if (!tools || tools.length === 0) return null;
  return (
    <div className={s.group}>
      <h5 className={s.subhead}>{t.brainTools}</h5>
      <p className={s.hint}>{t.brainToolsHint}</p>
      <ul className={s.list} aria-label={t.brainTools}>
        {tools.map((x) => <BrainToolRow key={`${x.brain}/${x.name}`} tool={x} />)}
      </ul>
    </div>
  );
}

function BrainToolRow({ tool }: { tool: BrainTool }) {
  const refetch = useRefetchConnected();
  const call = useHeldCall();
  const label = t.brainTool(t.brains[tool.brain] ?? tool.brain, plainText(tool.name));
  const setOn = async (on: boolean) => {
    const r = await call.run("mcp.cli_set_enabled", { brain: tool.brain, name: tool.name, enabled: on }, { reason: on ? t.turnOn(label) : t.turnOff(label) });
    if (r && !heldAsk(r)) refetch("brainTools");
  };
  return (
    <li className={s.item}>
      <RowName name={label} value={call.waiting ? "pending" : tool.enabled ? "on" : "off"} busy={call.busy} onChange={(on) => { void setOn(on); }} />
      <Outcome call={call} switchSays />
    </li>
  );
}

function Sharing() {
  const g = useGateway(true);
  if (!g) return null;
  return <p className={s.line}>{g.sessions > 0 ? t.sharing(g.sessions) : t.sharingOff}</p>;
}

function OldLinks() {
  const links = useOldLinks(true);
  if (!links || links.length === 0) return null;
  return (
    <div className={s.group}>
      <h5 className={s.subhead}>{t.oldLinks}</h5>
      <p className={s.hint}>{t.oldLinksHint}</p>
      <ul className={s.list} aria-label={t.oldLinks}>
        {links.map((x) => <OldLinkRow key={x.id} service={x.service} />)}
      </ul>
    </div>
  );
}

function OldLinkRow({ service }: { service: string }) {
  const label = t.oldServices[service] ?? service;
  const refetch = useRefetchConnected();
  const call = useHeldCall();
  const [asking, setAsking] = useState(false);
  const [back, setBack] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (asking) cancel.current?.focus();
    else if (back) opener.current?.focus();
  }, [asking, back]);
  const go = async () => {
    if (call.busy) return;
    const r = await call.run("connectors.remove", { service }, { reason: t.removeOld(label) });
    if (r) refetch("oldLinks");
  };
  return (
    <li className={s.item}>
      <div className={s.itemHead}>
        <span className={s.itemName}>{t.oldLink(label)}</span>
        {!asking && (
          <button ref={opener} type="button" className={s.quiet} aria-label={t.removeOld(label)} onClick={() => { setBack(false); setAsking(true); }}>
            {t.remove}
          </button>
        )}
      </div>
      {asking && (
        <div className={s.form}>
          <p className={s.line}>{t.removeOldWill(label)}</p>
          <div className={s.buttons}>
            <button type="button" className={s.danger} aria-disabled={call.busy || undefined} onClick={() => { void go(); }}>
              {t.remove}
            </button>
            <button ref={cancel} type="button" className={s.quiet} onClick={() => { setAsking(false); setBack(true); }}>
              {root.cancel}
            </button>
          </div>
        </div>
      )}
      <Outcome call={call} />
    </li>
  );
}
