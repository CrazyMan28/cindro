/**
 * Remote machines (P05): one line until opened, then each paired machine with its system and
 * whether it's online. A machine opens to Run (output and exit code), its screen, and its
 * Virtual machines; Forget is under More. Add a machine shows a code and the command to run there,
 * and says when the machine paired. A phone only says these are set from a computer.
 */
import { useState } from "react";
import { connected as common, machines as copy } from "../../../copy/strings";
import type { RemoteMachine } from "../../../protocol/contractA/methods/machines";
import { clock, spaced, useRole, useSecondsLeft } from "../../../services/devices";
import { minutesSince } from "../../../services/folders";
import {
  copyText,
  type MachineCode,
  osLabel,
  useForgetMachine,
  useMachineCode,
  useMachineList,
  usePairStatus,
  useRun,
  useScreen,
} from "../../../services/machines";
import { Segmented } from "../../../ui/Segmented";
import { Skeleton } from "../../../ui/Skeleton";
import * as c from "../connected/connected.css";
import * as d from "../devices/devices.css";
import * as f from "../folders/folders.css";
import { Section } from "../you/Section";
import * as s from "./machines.css";
import { VirtualMachines } from "./VirtualMachines";

export function MachinesSection() {
  const role = useRole();
  return (
    <Section row="machines" title={copy.title}>
      {role === "phone" ? <p className={c.hint}>{copy.phone}</p> : <Machines />}
    </Section>
  );
}

function Machines() {
  const { list, problem, retry } = useMachineList(true);
  const [open, setOpen] = useState(false);
  if (problem) {
    return (
      <div className={d.summary}>
        <p className={d.summaryText} role="status">{problem}</p>
        <button type="button" className={c.quiet} onClick={retry}>
          {copy.tryAgain}
        </button>
      </div>
    );
  }
  const online = list?.filter((m) => m.status === "online").length ?? 0;
  return (
    <>
      <Skeleton loading={!list} onRetry={retry} lines={1}>
        <div className={d.summary}>
          <p className={d.summaryText}>{list && list.length > 0 ? copy.summary(list.length, online) : copy.none}</p>
          <button
            type="button"
            className={c.small}
            aria-expanded={open}
            aria-label={open ? common.closeThing(copy.title) : common.openThing(copy.title)}
            onClick={() => { setOpen((o) => !o); }}
          >
            {open ? common.close : common.open}
          </button>
        </div>
      </Skeleton>
      {open && list && (
        <div className={c.fold}>
          {list.length > 0 && (
            <ul className={c.list} aria-label={copy.title}>
              {list.map((m) => (
                <MachineItem key={m.id} machine={m} />
              ))}
            </ul>
          )}
          <AddMachine list={list} />
        </div>
      )}
    </>
  );
}

function MachineItem({ machine }: { machine: RemoteMachine }) {
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(false);
  const [asking, setAsking] = useState(false);
  const forget = useForgetMachine();
  const name = machine.name || machine.id;
  const online = machine.status === "online";
  const state = online ? copy.online : machine.last_seen ? `${copy.offline} · ${copy.seen(minutesSince(machine.last_seen))}` : copy.offline;
  return (
    <li className={c.item}>
      <div role={open ? "group" : undefined} aria-label={open ? name : undefined} className={c.fold}>
        <div className={c.itemHead}>
          <div className={c.itemText}>
            <h5 className={c.itemName}>{name}</h5>
            <span className={c.itemSub}>
              <span className={d.dot} data-online={online} aria-hidden="true" />
              {copy.sub(osLabel(machine.os), state)}
            </span>
          </div>
          <div className={c.buttons}>
            <button type="button" className={c.small} aria-expanded={open} aria-label={open ? common.closeThing(name) : common.openThing(name)} onClick={() => { setOpen((o) => !o); }}>
              {open ? common.close : common.open}
            </button>
            <button type="button" className={c.quiet} aria-expanded={more} aria-label={common.moreFor(name)} onClick={() => { setMore((m) => !m); setAsking(false); }}>
              {common.more}
            </button>
          </div>
        </div>
        {open && (
          <div className={c.fold}>
            {!online && <p className={c.hint}>{copy.offlineHint(name)}</p>}
            <Run machine={machine.id} name={name} />
            <Screen machine={machine.id} name={name} />
            <VirtualMachines machine={machine.id} name={name} />
          </div>
        )}
        {more && (
          <div className={c.fold}>
            {asking ? (
              <>
                <p className={c.line}>{copy.forgetWill(name)}</p>
                <div className={c.buttons}>
                  <button type="button" className={c.danger} disabled={forget.busy} onClick={() => { void forget.forget(machine.id); }}>
                    {copy.forget}
                  </button>
                  <button type="button" className={c.quiet} onClick={() => { setAsking(false); }}>
                    {common.cancel}
                  </button>
                </div>
              </>
            ) : (
              <div className={c.buttons}>
                <button type="button" className={c.small} onClick={() => { setAsking(true); }}>
                  {copy.forgetThing(name)}
                </button>
              </div>
            )}
            {forget.error && <p className={c.error} role="alert">{forget.error}</p>}
          </div>
        )}
      </div>
    </li>
  );
}

function Run({ machine, name }: { machine: string; name: string }) {
  const run = useRun(machine);
  const [cmd, setCmd] = useState("");
  return (
    <form
      className={s.run}
      onSubmit={(e) => {
        e.preventDefault();
        if (cmd.trim()) run.run(cmd.trim());
      }}
    >
      <div className={s.runRow}>
        <input className={`${c.input} ${s.cmd}`} aria-label={copy.commandFor(name)} value={cmd} spellCheck={false} onChange={(e) => { setCmd(e.target.value); }} />
        <button type="submit" className={c.small} disabled={run.busy || !cmd.trim()}>
          {copy.run}
        </button>
      </div>
      {run.busy && <p className={c.waiting} role="status" aria-busy="true">{copy.running(name)}</p>}
      {run.error && <p className={c.error} role="alert">{run.error}</p>}
      {run.ran && (
        <>
          {run.ran.output && <pre className={f.text}>{run.ran.output}</pre>}
          {run.ran.exit !== undefined && <p className={run.ran.exit === 0 ? c.good : c.error}>{copy.finished(run.ran.exit)}</p>}
        </>
      )}
    </form>
  );
}

function Screen({ machine, name }: { machine: string; name: string }) {
  const screen = useScreen(machine);
  return (
    <div className={c.fold}>
      <div className={c.buttons}>
        <button type="button" className={c.small} disabled={screen.busy} onClick={screen.get}>
          {copy.seeScreen(name)}
        </button>
      </div>
      {screen.busy && <p className={c.hint} aria-busy="true">{copy.gettingScreen}</p>}
      {screen.error && <p className={c.error} role="alert">{screen.error}</p>}
      {screen.image && <img className={s.screen} src={screen.image} alt={copy.screenOf(name)} />}
    </div>
  );
}

type Os = "linux" | "windows";

function AddMachine({ list }: { list: RemoteMachine[] }) {
  const pair = useMachineCode();
  const status = usePairStatus(pair.code?.bootstrap);
  const [open, setOpen] = useState(false);
  const pairedName = status.paired === undefined ? undefined : (list.find((m) => m.id === status.paired)?.name ?? "");
  const show = open && pairedName === undefined;
  return (
    <div className={c.fold}>
      <div className={c.buttons}>
        <button
          type="button"
          className={c.small}
          aria-expanded={show}
          onClick={() => {
            if (show) {
              setOpen(false);
              pair.drop();
              return;
            }
            setOpen(true);
            pair.mint();
          }}
        >
          {copy.add}
        </button>
      </div>
      {open && pairedName !== undefined && <p className={c.good} role="status">{pairedName ? copy.paired(pairedName) : copy.pairedNoName}</p>}
      {show && (
        <div role="group" aria-label={copy.add} className={c.form}>
          {pair.error ? (
            <>
              <p className={c.error}>{pair.error}</p>
              <NewCode onNew={pair.mint} />
            </>
          ) : pair.code ? (
            <Code key={pair.code.bootstrap} code={pair.code} expired={status.expired} onNew={pair.mint} />
          ) : (
            <p className={c.hint} aria-busy="true">…</p>
          )}
        </div>
      )}
    </div>
  );
}

function NewCode({ onNew }: { onNew: () => void }) {
  return (
    <div className={c.buttons}>
      <button type="button" className={c.small} onClick={onNew}>
        {copy.newCode}
      </button>
    </div>
  );
}

function Code({ code, expired, onNew }: { code: MachineCode; expired: boolean; onNew: () => void }) {
  const left = useSecondsLeft(code.expiresAt);
  const [os, setOs] = useState<Os>("linux");
  const [copied, setCopied] = useState(false);
  if (expired || left === 0) {
    return (
      <>
        <p className={c.line}>{copy.ranOut}</p>
        <NewCode onNew={onNew} />
      </>
    );
  }
  const cmd = os === "windows" ? code.windows : code.linux;
  return (
    <>
      <p className={c.hint}>{copy.addHint}</p>
      <div className={s.codeRow}>
        <div className={d.pairText}>
          <span className={c.subhead}>{copy.code}</span>
          <p className={d.code}>{spaced(code.code)}</p>
        </div>
        <span className={d.timer} role="timer">{clock(left)}</span>
      </div>
      <span className={c.subhead} aria-hidden="true">{copy.system}</span>
      <Segmented
        label={copy.system}
        options={[
          { id: "linux", label: osLabel("linux") },
          { id: "windows", label: osLabel("windows") },
        ]}
        value={os}
        onChange={(next) => { setOs(next); setCopied(false); }}
      />
      <pre className={f.text} data-testid="install-cmd">{cmd}</pre>
      <div className={c.buttons}>
        <button
          type="button"
          className={c.primary}
          onClick={() => {
            void copyText(cmd).then(setCopied);
          }}
        >
          {copied ? copy.copied : copy.copyCmd}
        </button>
      </div>
    </>
  );
}
