/**
 * Coding agents (P04): which agents each computer has, one line until opened (a count and what
 * needs you once there are several); Install and Sign in run on that computer and show Core's
 * progress (`coding.install`: waiting for your OK, its lines in a small well, then done or failed
 * with Try again), then the list reads again (`coding.changed`). It never dead-ends: with no
 * computer it offers Add a computer (or Ask Cindro on another device), an offline computer says
 * how to bring it back, and where no bot may code yet it offers Ask Cindro.
 */
import { useRef, useState } from "react";
import { connected as common, devices } from "../../../copy/strings";
import type { CodingAgent, CodingComputer } from "../../../protocol/contractA/methods/devices";
import { useDetail } from "../../../services/chat";
import { type CodingMethod, useCodingAgents, useCodingRun, useDevicesUi, useRefetchCoding, useRole } from "../../../services/devices";
import { useAskCindro } from "../../../services/settings";
import { ReceiptPill } from "../../../ui/ReceiptPill";
import { Skeleton } from "../../../ui/Skeleton";
import * as c from "../connected/connected.css";
import { Section } from "../you/Section";
import * as s from "./devices.css";
import { Refusal } from "./DevicesSection";
import { Fold } from "./Fold";

const copy = devices.coding;
const labelOf = (a: CodingAgent) => a.label || a.agent;
const nameOf = (pc: CodingComputer) => pc.name || pc.device_id;
const installedOn = (pc: CodingComputer) => pc.agents.filter((a) => a.installed).map(labelOf);

function summaryOf(computers: CodingComputer[]): string {
  if (computers.length > 1) {
    const agents = computers.reduce((n, pc) => n + installedOn(pc).length, 0);
    return copy.count(agents, computers.length);
  }
  const pc = computers[0];
  const have = pc ? installedOn(pc) : [];
  return pc && have.length > 0 ? copy.on(have.join(", "), nameOf(pc)) : copy.noneInstalled;
}

const needsSignIn = (computers: CodingComputer[]) =>
  computers.reduce((n, pc) => n + pc.agents.filter((a) => a.installed && a.signed_in === false).length, 0);

export function CodingSection() {
  const { computers, error } = useCodingAgents();
  const refetch = useRefetchCoding();
  const role = useRole();
  const devicesUi = useDevicesUi();
  const ask = useAskCindro();
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const needs = computers ? needsSignIn(computers) : 0;
  const summary = () => {
    if (error) return <Refusal why={error} onRetry={refetch} />;
    if (computers?.length === 0)
      return (
        <div className={s.summary}>
          <p className={s.summaryText}>{copy.noComputers}</p>
          {role === "admin" ? (
            <button type="button" className={c.small} onClick={() => { devicesUi.show("client"); }}>
              {devices.addComputer}
            </button>
          ) : (
            <button type="button" className={c.small} onClick={() => { ask(copy.setUpAsk); }}>
              {devices.askCindro}
            </button>
          )}
        </div>
      );
    return (
      <Skeleton loading={!computers} onRetry={refetch} lines={1}>
        {computers && (
          <div className={s.summary}>
            <div className={s.summaryLine}>
              <p className={s.summaryText}>{summaryOf(computers)}</p>
              {needs > 0 && <span className={s.needsChip}>{copy.needsSignIn(needs)}</span>}
            </div>
            <button
              ref={opener}
              type="button"
              className={c.small}
              aria-expanded={open}
              aria-label={open ? common.closeThing(copy.title) : common.openThing(copy.title)}
              onClick={() => { setOpen((o) => !o); }}
            >
              {open ? common.close : common.open}
            </button>
          </div>
        )}
      </Skeleton>
    );
  };
  return (
    <Section row="coding" title={copy.title}>
      {summary()}
      <Fold
        open={open && computers !== undefined && computers.length > 0}
        className={`${c.fold} ${s.groups}`}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation();
          setOpen(false);
          opener.current?.focus();
        }}
      >
        {computers?.map((pc) => (
          <Computer key={pc.device_id} pc={pc} />
        ))}
      </Fold>
    </Section>
  );
}

function Computer({ pc }: { pc: CodingComputer }) {
  const ask = useAskCindro();
  const name = nameOf(pc);
  if (!pc.online) {
    const have = installedOn(pc);
    return (
      <div className={`${s.group} ${s.offline}`}>
        <p className={c.line}>{have.length > 0 ? copy.offlineWith(name, have.join(", ")) : copy.offline(name)}</p>
        <p className={c.hint}>{copy.backHint(name)}</p>
      </div>
    );
  }
  return (
    <div className={s.group}>
      <span className={s.groupHead}>{name}</span>
      {!pc.shared && (
        <div className={c.buttons}>
          <p className={c.line}>{copy.notShared(name)}</p>
          <button type="button" className={c.small} onClick={() => { ask(copy.letBots(name)); }}>
            {devices.askCindro}
          </button>
        </div>
      )}
      <ul className={c.list} aria-label={copy.list(name)}>
        {pc.agents.map((a) => (
          <AgentItem key={a.agent} pc={pc} agent={a} />
        ))}
      </ul>
    </div>
  );
}

function statusOf(a: CodingAgent, detailed: boolean): string {
  if (!a.installed) return copy.notInstalled;
  const parts: string[] = [copy.installed];
  if (detailed && a.version) parts.push(a.version);
  if (a.signed_in === true) parts.push(copy.signedIn);
  else if (a.signed_in === false) parts.push(copy.notSignedIn);
  return parts.join(" · ");
}

function AgentItem({ pc, agent }: { pc: CodingComputer; agent: CodingAgent }) {
  const [detail] = useDetail("connected");
  const ask = useAskCindro();
  const { run, state, busy, error, code } = useCodingRun(pc.device_id, agent.agent);
  const label = labelOf(agent);
  const name = nameOf(pc);
  const login = state.action === "login";
  const method: CodingMethod = login ? "coding.login" : "coding.install";
  const going = busy || state.phase === "waiting" || state.phase === "running";
  // Install and Sign in show only while nothing is under way (Try again stands in after a failure).
  const offer = pc.shared && !going && (state.phase === "idle" || state.phase === "no");
  const well =
    state.lines.length > 0 ? (
      <ul className={s.well} role="log" aria-label={copy.well(label, name)}>
        {state.lines.map((line, i) => (
          <li key={`${String(i)}:${line}`} className={s.wellLine}>
            {line}
          </li>
        ))}
      </ul>
    ) : null;
  return (
    <li className={c.item}>
      <div className={c.itemHead}>
        <div className={c.itemText}>
          <h5 className={c.itemName}>{label}</h5>
          <span className={agent.installed && agent.signed_in === false ? `${c.itemSub} ${s.needsYou}` : c.itemSub}>{statusOf(agent, detail === "detailed")}</span>
        </div>
        {offer && !agent.installed && (
          <button type="button" className={c.small} aria-label={copy.installThing(label)} onClick={() => { run("coding.install"); }}>
            {copy.install}
          </button>
        )}
        {offer && agent.installed && agent.signed_in === false && (
          <button type="button" className={c.small} aria-label={copy.signInThing(label)} onClick={() => { run("coding.login"); }}>
            {copy.signIn}
          </button>
        )}
      </div>
      {state.phase === "waiting" && <p className={c.waiting} role="status">{state.message || copy.waiting}</p>}
      {state.phase === "running" && (
        <>
          <p className={c.hint} role="status">{login ? copy.signingIn : copy.installing}</p>
          {well}
        </>
      )}
      {state.phase === "done" && (
        <div role="status">
          <ReceiptPill tone="done" parts={[login ? copy.signedInPill(label) : copy.installedPill(label)]} />
        </div>
      )}
      {state.phase === "failed" && (
        <>
          <p className={c.error} role="alert">{login ? copy.signInFailedOn(label, name) : copy.failedOn(label, name)}</p>
          {well}
          <div className={c.buttons}>
            <button type="button" className={c.small} onClick={() => { run(method); }}>
              {copy.tryAgain}
            </button>
            <button type="button" className={c.quiet} onClick={() => { ask(copy.fixAsk(label, name)); }}>
              {devices.askCindro}
            </button>
          </div>
        </>
      )}
      {state.phase === "no" && <p className={c.error} role="status">{copy.saidNo}</p>}
      {error && (
        <div className={c.buttons}>
          <p className={c.error} role="alert">{error}</p>
          {code === "not_shared" && (
            <button type="button" className={c.small} onClick={() => { ask(copy.letBots(name)); }}>
              {devices.askCindro}
            </button>
          )}
        </div>
      )}
    </li>
  );
}
