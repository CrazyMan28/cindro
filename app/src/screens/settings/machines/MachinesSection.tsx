/**
 * Remote machines (P05): one line until opened, then each paired machine with its system and
 * whether it's online (read again on every open and every 30 s). An online machine opens to Run
 * (the seconds while it runs, the output to copy), its screen and, on Linux, its Virtual machines;
 * an offline one only says so. More opens Forget's "This will…" directly. Add a machine leads with
 * the command to paste, says it's waiting, and lands on the new machine. Not set up, or no key:
 * the line says so with a way on (Ask Cindro) and Try again. A phone only says these are set from
 * a computer.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { connected as common, machines as copy } from "../../../copy/strings";
import type { RemoteMachine } from "../../../protocol/contractA/methods/machines";
import { clock, spaced, useRole, useSecondsLeft } from "../../../services/devices";
import { minutesSince } from "../../../services/folders";
import {
  copyText,
  type Failure,
  type MachineCode,
  osLabel,
  useForgetMachine,
  useMachineCode,
  useMachineList,
  usePairStatus,
  useRun,
  useScreen,
} from "../../../services/machines";
import { useAskCindroAbout } from "../../../services/settings";
import { CopyButton } from "../../../ui/CopyButton";
import { ReceiptPill } from "../../../ui/ReceiptPill";
import { Segmented } from "../../../ui/Segmented";
import * as c from "../connected/connected.css";
import { Press, Slow } from "../connected/Pending";
import * as d from "../devices/devices.css";
import { Section } from "../you/Section";
import * as s from "./machines.css";
import { VirtualMachines } from "./VirtualMachines";

export function MachinesSection() {
  const role = useRole();
  const phone = role === "phone";
  // The section's own read (P01's Section): outlines until outpost-mcp answers or refuses, "Not connected" with no Core.
  const machines = useMachineList(!phone);
  return (
    <Section row="machines" title={copy.title} loading={!phone && !machines.list && !machines.problem} onRetry={machines.retry} lines={1}>
      {phone ? <p className={c.hint}>{copy.phone}</p> : <Machines {...machines} />}
    </Section>
  );
}

function Machines({ list, problem, retry, host }: ReturnType<typeof useMachineList>) {
  const ask = useAskCindroAbout();
  const pair = useMachineCode(host);
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [fresh, setFresh] = useState<string | undefined>(undefined);
  const [forgotten, setForgotten] = useState<string | undefined>(undefined);
  const { mint } = pair;
  const startAdding = useCallback(() => {
    setAdding(true);
    mint();
  }, [mint]);
  if (problem) {
    return (
      <div className={c.foldSoft}>
        <p className={d.summaryText} role="status">{problem.text}</p>
        <div className={c.buttons}>
          {problem.fix === "setUp" && (
            <button type="button" className={c.primary} onClick={() => { ask(copy.setUpAsk(host)); }}>
              {copy.setUp}
            </button>
          )}
          {problem.fix === "key" && (
            <button type="button" className={c.primary} onClick={() => { ask(copy.addKeyAsk(host)); }}>
              {copy.addKey}
            </button>
          )}
          <button type="button" className={c.quiet} onClick={retry}>
            {copy.tryAgain}
          </button>
        </div>
      </div>
    );
  }
  const online = list?.filter((m) => m.status === "online").length ?? 0;
  const empty = list?.length === 0;
  return (
    <>
      <div className={d.summary}>
        <p className={d.summaryText}>{list && list.length > 0 ? copy.summary(list.length, online) : copy.none}</p>
        {empty ? (
          !adding && (
            <button type="button" className={c.primary} onClick={startAdding}>
              {copy.add}
            </button>
          )
        ) : (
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
      {(open || (empty && adding)) && list && (
        <div className={c.foldSoft}>
          {forgotten && <ReceiptPill tone="done" parts={[copy.forgotten(forgotten)]} />}
          {list.length > 0 && (
            <ul className={c.list} aria-label={copy.title}>
              {list.map((m) => (
                <MachineItem key={m.id} machine={m} landed={fresh === m.id} onForgotten={setForgotten} />
              ))}
            </ul>
          )}
          <AddMachine
            list={list}
            host={host}
            pair={pair}
            adding={adding}
            hideButton={empty}
            onToggle={() => {
              if (adding) {
                setAdding(false);
                pair.drop();
              } else startAdding();
            }}
            focusToken={forgotten}
            onPaired={(id) => {
              setAdding(false);
              setFresh(id);
              setOpen(true);
            }}
          />
        </div>
      )}
    </>
  );
}

function MachineItem({ machine, landed, onForgotten }: { machine: RemoteMachine; landed: boolean; onForgotten: (name: string) => void }) {
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(false);
  const name = machine.name || machine.id;
  const forget = useForgetMachine(name);
  const openRef = useRef<HTMLButtonElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const online = machine.status === "online";
  const state = online ? copy.online : machine.last_seen ? copy.offlineSeen(minutesSince(machine.last_seen)) : copy.offline;
  useEffect(() => {
    if (landed) openRef.current?.focus();
  }, [landed]);
  return (
    <li className={c.item}>
      <div role={open ? "group" : undefined} aria-label={open ? name : undefined} className={c.foldSoft}>
        <div className={c.itemHead}>
          <div className={c.itemText}>
            <h5 className={`${c.itemName} ${s.name}`} title={name}>{name}</h5>
            <span className={c.itemSub}>
              <span className={d.dot} data-online={online} aria-hidden="true" />
              {copy.sub(osLabel(machine.os), state)}
            </span>
          </div>
          <div className={c.buttons}>
            <button ref={openRef} type="button" className={c.small} aria-expanded={open} aria-label={open ? common.closeThing(name) : common.openThing(name)} onClick={() => { setOpen((o) => !o); }}>
              {open ? common.close : common.open}
            </button>
            <button ref={moreRef} type="button" className={c.quiet} aria-expanded={more} aria-label={common.moreFor(name)} onClick={() => { setMore((m) => !m); }}>
              {common.more}
            </button>
          </div>
        </div>
        {open &&
          (online ? (
            <div className={c.foldSoft}>
              <Run machine={machine.id} name={name} />
              <Screen machine={machine.id} name={name} />
              {machine.os.toLowerCase() === "linux" && <VirtualMachines machine={machine.id} name={name} />}
            </div>
          ) : (
            <p className={c.hint}>{copy.offlineHint(name)}</p>
          ))}
        {more && (
          <div className={c.foldSoft}>
            <p className={c.line}>{copy.forgetWill(name)}</p>
            <div className={c.buttons}>
              <Press
                className={c.danger}
                busy={forget.busy}
                busyLabel={copy.forgetting}
                onPress={() => {
                  void forget.forget(machine.id).then((ok) => {
                    if (ok) onForgotten(name);
                  });
                }}
              >
                {copy.forget}
              </Press>
              <button
                type="button"
                className={c.quiet}
                autoFocus
                onClick={() => {
                  setMore(false);
                  moreRef.current?.focus();
                }}
              >
                {common.cancel}
              </button>
            </div>
            {forget.busy && <Slow text={copy.forgettingThing(name)} />}
            {forget.failure && <p className={c.error} role="alert">{forget.failure.text}</p>}
          </div>
        )}
      </div>
    </li>
  );
}

/** A refusal in plain words, with Ask Cindro when there's something to fix. */
function Refusal({ failure }: { failure: Failure }) {
  const ask = useAskCindroAbout();
  return (
    <div className={c.foldSoft}>
      <p className={c.error} role="alert">{failure.text}</p>
      <div className={c.buttons}>
        <button type="button" className={c.quiet} onClick={() => { ask(copy.fixAsk(failure.text)); }}>
          {copy.askCindro}
        </button>
      </div>
    </div>
  );
}

function Run({ machine, name }: { machine: string; name: string }) {
  const run = useRun(machine, name);
  const [cmd, setCmd] = useState("");
  const ran = run.ran;
  return (
    <form
      className={s.run}
      onSubmit={(e) => {
        e.preventDefault();
        if (!run.busy && cmd.trim()) run.run(cmd.trim());
      }}
    >
      <div className={s.runRow}>
        <label className={`${c.label} ${s.cmd}`}>
          {copy.command}
          <input
            className={c.input}
            aria-label={copy.commandFor(name)}
            placeholder={copy.commandHint(name)}
            value={cmd}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            onChange={(e) => { setCmd(e.target.value); }}
          />
        </label>
        <Press type="submit" className={c.small} busy={run.busy} busyLabel={copy.runningShort} disabled={!cmd.trim()} onPress={() => undefined}>
          {copy.run}
        </Press>
      </div>
      {run.busy && (
        <>
          <Slow text={copy.running(name)} />
          <div className={c.buttons}>
            <button type="button" className={c.quiet} onClick={run.stop}>
              {copy.stopWaiting}
            </button>
          </div>
        </>
      )}
      {run.stopped && !run.busy && <p className={c.hint} role="status">{copy.stoppedWaiting(name)}</p>}
      {run.failure && <Refusal failure={run.failure} />}
      {ran && (
        <section className={s.output} aria-label={copy.outputFrom(name)}>
          {ran.output && (
            <div className={s.wellHead}>
              <pre className={s.well}>{ran.output}</pre>
            </div>
          )}
          <div className={s.wellHead}>
            <p className={ran.timedOut || (ran.exit ?? 0) !== 0 ? c.error : c.good} role="status">
              {ran.timedOut ? copy.timedOut : ran.exit === undefined || ran.exit === 0 ? copy.done : copy.failedExit(ran.exit)}
            </p>
            {ran.output && <CopyButton text={ran.output} />}
          </div>
        </section>
      )}
    </form>
  );
}

function Screen({ machine, name }: { machine: string; name: string }) {
  const screen = useScreen(machine, name);
  const shot = screen.shot;
  return (
    <div className={c.foldSoft}>
      <div className={c.buttons}>
        <Press className={c.small} busy={screen.busy} busyLabel={copy.gettingScreen(name)} label={shot ? undefined : copy.seeScreenOf(name)} onPress={screen.get}>
          {shot ? copy.takeAnother : copy.seeScreen}
        </Press>
      </div>
      {screen.busy && <Slow text={copy.gettingScreen(name)} />}
      {screen.failure && <p className={c.error} role="alert">{screen.failure.text}</p>}
      {shot && (
        <figure className={c.foldSoft}>
          <img className={s.screen} src={shot.image} alt={copy.screenOf(name)} />
          <figcaption className={c.itemSub}>{copy.shotWhen(name, copy.when(minutesSince(shot.at)))}</figcaption>
        </figure>
      )}
    </div>
  );
}

type Os = "linux" | "windows";

function AddMachine({ list, host, pair, adding, hideButton, onToggle, focusToken, onPaired }: {
  list: RemoteMachine[];
  host: string;
  pair: ReturnType<typeof useMachineCode>;
  adding: boolean;
  hideButton: boolean;
  onToggle: () => void;
  focusToken: string | undefined;
  onPaired: (id: string) => void;
}) {
  const ask = useAskCindroAbout();
  const [paired, setPaired] = useState<string | undefined>(undefined);
  const addRef = useRef<HTMLButtonElement>(null);
  const landed = useCallback(
    (id: string) => {
      setPaired(id);
      onPaired(id);
    },
    [onPaired],
  );
  const end = usePairStatus(adding ? pair.code : undefined, host, landed);
  useEffect(() => {
    if (focusToken) addRef.current?.focus();
  }, [focusToken]);
  const pairedName = paired === undefined || adding ? undefined : (list.find((m) => m.id === paired)?.name ?? "");
  return (
    <div className={c.foldSoft}>
      {!hideButton && (
        <div className={c.buttons}>
          <button
            ref={addRef}
            type="button"
            className={c.small}
            aria-expanded={adding}
            onClick={() => {
              setPaired(undefined);
              onToggle();
            }}
          >
            {copy.add}
          </button>
        </div>
      )}
      {pairedName !== undefined && <ReceiptPill tone="done" parts={[pairedName ? copy.paired(pairedName) : copy.pairedNoName]} />}
      {adding && (
        <div role="group" aria-label={copy.add} className={d.pair}>
          <div className={d.pairText}>
            {pair.failure ? (
              <>
                <p className={c.error} role="alert">{pair.failure.text}</p>
                <div className={c.buttons}>
                  {pair.tailnet ? (
                    <button type="button" className={c.primary} onClick={() => { ask(copy.tailnetAsk(host)); }}>
                      {copy.askTailnet}
                    </button>
                  ) : (
                    <NewCode onNew={pair.mint} />
                  )}
                </div>
              </>
            ) : pair.code ? (
              <Code key={`${pair.code.bootstrap}:${String(pair.code.expiresAt)}`} code={pair.code} end={end} onNew={pair.mint} />
            ) : (
              <Slow text={copy.gettingCode} className={c.hint} />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function NewCode({ onNew }: { onNew: () => void }) {
  return (
    <button type="button" className={c.small} autoFocus onClick={onNew}>
      {copy.newCode}
    </button>
  );
}

function Code({ code, end, onNew }: { code: MachineCode; end: ReturnType<typeof usePairStatus>; onNew: () => void }) {
  const left = useSecondsLeft(code.expiresAt);
  const [os, setOs] = useState<Os>("linux");
  const [copied, setCopied] = useState<boolean | undefined>(undefined);
  if (end?.kind === "refused") {
    return (
      <>
        <p className={c.error} role="alert">{end.text}</p>
        <div className={c.buttons}>
          <NewCode onNew={onNew} />
        </div>
      </>
    );
  }
  if (end?.kind === "ranOut" || left === 0) {
    return (
      <>
        <p className={c.line} role="status">{copy.ranOut}</p>
        <div className={c.buttons}>
          <NewCode onNew={onNew} />
        </div>
      </>
    );
  }
  const cmd = os === "windows" ? code.windows : code.linux;
  return (
    <>
      <span className={c.subhead} aria-hidden="true">{copy.system}</span>
      <Segmented
        label={copy.system}
        options={[
          { id: "linux", label: osLabel("linux") },
          { id: "windows", label: osLabel("windows") },
        ]}
        value={os}
        onChange={(next) => { setOs(next); setCopied(undefined); }}
      />
      <p className={c.hint}>{copy.pasteThis}</p>
      <pre className={s.install} data-testid="install-cmd">{cmd}</pre>
      <div className={c.buttons}>
        <button
          type="button"
          className={c.primary}
          autoFocus
          onClick={() => {
            void copyText(cmd).then(setCopied);
          }}
        >
          {copied === true ? copy.copied : copy.copyCmd}
        </button>
      </div>
      {copied === false && <p className={c.error} role="alert">{copy.copyFailed}</p>}
      <div className={s.codeLine}>
        <span>{copy.codeLine(spaced(code.code))}</span>
        <span className={d.timer} role="timer" aria-label={copy.codeLeft(clock(left))}>{clock(left)}</span>
      </div>
      <p className={c.progress} role="status">{copy.waitingPair}</p>
    </>
  );
}
