/**
 * Coding agents (P04): which agents each computer has, one line until opened; Install and Sign in
 * run on that computer and show Core's progress (`coding.install`), then the list reads again
 * (`coding.changed`). A refusal (not shared, offline, busy) shows Core's words.
 */
import { useState } from "react";
import { connected as common, devices } from "../../../copy/strings";
import type { CodingAgent, CodingComputer } from "../../../protocol/contractA/methods/devices";
import { useCaller, useCodingAgents, useCodingProgress, useRefetchCoding, type Progress } from "../../../services/devices";
import { Skeleton } from "../../../ui/Skeleton";
import * as c from "../connected/connected.css";
import { Section } from "../you/Section";
import * as s from "./devices.css";

const copy = devices.coding;
const labelOf = (a: CodingAgent) => a.label || a.agent;

function summaryOf(computers: CodingComputer[]): string {
  if (computers.length === 0) return copy.noComputers;
  const parts = computers
    .map((pc) => {
      const have = pc.agents.filter((a) => a.installed).map(labelOf);
      return have.length > 0 ? copy.on(have.join(", "), pc.name || pc.device_id) : "";
    })
    .filter((p) => p !== "");
  return parts.length > 0 ? parts.join(" · ") : copy.noneInstalled;
}

export function CodingSection() {
  const computers = useCodingAgents();
  const refetch = useRefetchCoding();
  const [open, setOpen] = useState(false);
  return (
    <Section row="coding" title={copy.title}>
      <Skeleton loading={!computers} onRetry={refetch} lines={1}>
        {computers && (
          <div className={s.summary}>
            <p className={s.summaryText}>{summaryOf(computers)}</p>
            {computers.length > 0 && (
              <button
                type="button"
                className={c.small}
                aria-expanded={open}
                aria-label={open ? common.closeThing(copy.title) : common.openThing(copy.title)}
                onClick={() => { setOpen((o) => !o); }}
              >
                {open ? common.close : common.open}
              </button>
            )}
          </div>
        )}
      </Skeleton>
      {open && computers && (
        <div className={c.fold}>
          {computers.map((pc) => (
            <Computer key={pc.device_id} pc={pc} />
          ))}
        </div>
      )}
    </Section>
  );
}

function Computer({ pc }: { pc: CodingComputer }) {
  const name = pc.name || pc.device_id;
  return (
    <div className={c.fold}>
      <span className={c.subhead}>{name}</span>
      {!pc.online && <p className={c.hint}>{copy.offline(name)}</p>}
      <ul className={c.list} aria-label={copy.list(name)}>
        {pc.agents.map((a) => (
          <AgentItem key={a.agent} computer={pc.device_id} online={pc.online} agent={a} />
        ))}
      </ul>
    </div>
  );
}

function statusOf(a: CodingAgent): string {
  if (!a.installed) return copy.notInstalled;
  const parts: string[] = [copy.installed];
  if (a.version) parts.push(a.version);
  if (a.signed_in === true) parts.push(copy.signedIn);
  else if (a.signed_in === false) parts.push(copy.notSignedIn);
  return parts.join(" · ");
}

function progressOf(p: Progress | undefined): { text: string; failed: boolean } | undefined {
  if (!p) return undefined;
  if (p.state === "running") return { text: p.action === "login" ? copy.signingIn : copy.installing, failed: false };
  if (p.state === "done") return { text: copy.done, failed: false };
  if (p.state === "failed") return { text: p.message || copy.failed, failed: true };
  return undefined;
}

function AgentItem({ computer, online, agent }: { computer: string; online: boolean; agent: CodingAgent }) {
  const call = useCaller();
  const progress = progressOf(useCodingProgress(computer, agent.agent));
  const label = labelOf(agent);
  const running = call.busy || progress?.text === copy.installing || progress?.text === copy.signingIn;
  const run = (method: "coding.install" | "coding.login") => {
    if (running) return;
    void call.run(method, { device_id: computer, agent: agent.agent });
  };
  return (
    <li className={c.item}>
      <div className={c.itemHead}>
        <div className={c.itemText}>
          <h5 className={c.itemName}>{label}</h5>
          <span className={c.itemSub}>{statusOf(agent)}</span>
        </div>
        {online && !agent.installed && (
          <button type="button" className={c.small} aria-label={copy.installThing(label)} aria-disabled={running || undefined} onClick={() => { run("coding.install"); }}>
            {copy.install}
          </button>
        )}
        {online && agent.installed && agent.signed_in === false && (
          <button type="button" className={c.small} aria-label={copy.signInThing(label)} aria-disabled={running || undefined} onClick={() => { run("coding.login"); }}>
            {copy.signIn}
          </button>
        )}
      </div>
      {progress && (
        <p className={progress.failed ? c.error : c.hint} role="status">
          {progress.text}
        </p>
      )}
      {call.error && <p className={c.error} role="alert">{call.error}</p>}
    </li>
  );
}
