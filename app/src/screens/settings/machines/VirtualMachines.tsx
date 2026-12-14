/**
 * A Linux machine's Virtual machines (P05, proxmox.*): asked only when you press Check (each call
 * runs on the machine and can take a minute, with the seconds shown). A machine with no VMs is not
 * Proxmox and gets nothing more. Otherwise, in order of need: the helper's questions, then one line
 * per VM (its state, its use, Left alone) with Restart and Leave alone behind its own More, then one
 * More for the rest: Look over every virtual machine, Alerts and Tell the helper.
 */
import { useEffect, useRef, useState } from "react";
import { connected as common, machines } from "../../../copy/strings";
import type { PingedRule, Vm, VmQuestion } from "../../../protocol/contractA/methods/machines";
import { useLeaveAlone, usePinged, useScout, useVmChange, useVmQuestions, useVms } from "../../../services/machines";
import { Segmented } from "../../../ui/Segmented";
import { srOnly } from "../../../ui/ui.css";
import * as c from "../connected/connected.css";
import { Press, Slow } from "../connected/Pending";
import * as s from "./machines.css";

const copy = machines.vms;

export function VirtualMachines({ machine, name }: { machine: string; name: string }) {
  const [on, setOn] = useState(false);
  const { vms, asking, error, retry } = useVms(machine, name, on);
  const head = useRef<HTMLHeadingElement>(null);
  const loaded = vms !== undefined;
  useEffect(() => {
    if (loaded) head.current?.focus();
  }, [loaded]);
  return (
    <div className={c.foldSoft}>
      {!on && (
        <div className={c.buttons}>
          <button type="button" className={c.small} aria-label={copy.checkOn(name)} onClick={() => { setOn(true); }}>
            {copy.check}
          </button>
        </div>
      )}
      {asking && <Slow text={copy.asking(name)} />}
      {error && (
        <>
          <p className={c.error} role="alert">{error}</p>
          <div className={c.buttons}>
            <button type="button" className={c.small} onClick={retry}>
              {copy.checkAgain}
            </button>
          </div>
        </>
      )}
      {vms && (
        <>
          <h6 ref={head} tabIndex={-1} className={c.subhead}>{copy.on(name)}</h6>
          {vms.length === 0 ? (
            <p className={c.hint}>{copy.none}</p>
          ) : (
            <>
              <Questions machine={machine} name={name} />
              <VmList machine={machine} name={name} vms={vms} />
              <MoreVms machine={machine} name={name} />
            </>
          )}
        </>
      )}
    </div>
  );
}

function VmList({ machine, name, vms }: { machine: string; name: string; vms: Vm[] }) {
  const alone = useLeaveAlone(machine, name);
  return (
    <>
      <ul className={c.list} aria-label={copy.on(name)}>
        {vms.map((vm) => (
          <VmItem key={vm.vmid} machine={machine} machineName={name} vm={vm} alone={alone} />
        ))}
      </ul>
      {alone.error && <p className={c.error} role="alert">{alone.error}</p>}
    </>
  );
}

function VmItem({ machine, machineName, vm, alone }: { machine: string; machineName: string; vm: Vm; alone: ReturnType<typeof useLeaveAlone> }) {
  const restart = useVmChange(machine, machineName);
  const [more, setMore] = useState(false);
  const [asking, setAsking] = useState(false);
  const [sent, setSent] = useState(false);
  const label = vm.name || String(vm.vmid);
  const use = copy.use(vm.cpu_pct, vm.mem_pct);
  const leftAlone = alone.isLeftAlone(vm);
  return (
    <li className={c.item}>
      <div className={c.itemHead}>
        <div className={c.itemText}>
          <h6 className={c.itemName}>{label}</h6>
          <span className={s.vmMeta}>
            <span className={s.vmState} data-state={vm.status}>{copy.state[vm.status] ?? vm.status}</span>
            {use && <span className={s.vmUse}>{use}</span>}
            {leftAlone && <span className={c.badge}>{copy.leftAlone}</span>}
            {vm.pending_restart && <span className={c.badgeWarn}>{copy.restartPending}</span>}
          </span>
        </div>
        <div className={c.buttons}>
          <button type="button" className={c.quiet} aria-expanded={more} aria-label={common.moreFor(label)} onClick={() => { setMore((m) => !m); setAsking(false); }}>
            {common.more}
          </button>
        </div>
      </div>
      {more && (
        <div className={c.foldSoft}>
          <div className={s.switchRow}>
            <button
              type="button"
              role="switch"
              aria-checked={leftAlone}
              aria-label={copy.leaveAlone(label)}
              aria-disabled={alone.busy || undefined}
              className={c.switchTrack}
              onClick={() => {
                if (!alone.busy) alone.leave(vm.vmid, !leftAlone);
              }}
            >
              <span className={c.switchKnob} />
            </button>
            <span className={c.line} aria-hidden="true">{copy.leaveAlone(label)}</span>
          </div>
          {alone.pending === vm.vmid ? <Slow text={copy.saving} /> : leftAlone && <p className={c.hint}>{copy.leftAloneHint(label)}</p>}
          {asking ? (
            <>
              <p className={c.line}>{copy.restartWill(label, machineName)}</p>
              <div className={c.buttons}>
                <Press
                  className={c.danger}
                  busy={restart.busy}
                  busyLabel={copy.restarting}
                  onPress={() => {
                    void restart.change("proxmox.restart_vm", { machine, vmid: vm.vmid }, "vms").then((ok) => {
                      if (!ok) return;
                      setAsking(false);
                      setSent(true);
                    });
                  }}
                >
                  {copy.restart}
                </Press>
                <button type="button" className={c.quiet} onClick={() => { setAsking(false); }}>
                  {common.cancel}
                </button>
              </div>
              {restart.busy && <Slow text={copy.restartingThing(label, machineName)} />}
            </>
          ) : (
            <div className={c.buttons}>
              <button type="button" className={c.small} aria-label={copy.restartThing(label)} onClick={() => { setAsking(true); setSent(false); }}>
                {copy.restart}
              </button>
            </div>
          )}
        </div>
      )}
      {sent && <p className={c.progress} role="status">{copy.restartSent(label)}</p>}
      {restart.error && <p className={c.error} role="alert">{restart.error}</p>}
    </li>
  );
}

function Questions({ machine, name }: { machine: string; name: string }) {
  const questions = useVmQuestions(machine, true);
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set());
  const [sent, setSent] = useState(false);
  const open = questions.filter((q) => !answered.has(q.qid));
  if (open.length === 0) return sent ? <p className={c.progress} role="status">{copy.sent}</p> : null;
  return (
    <div className={c.foldSoft}>
      <span className={c.subhead}>{copy.questions(name)}</span>
      {open.map((q) => (
        <Question
          key={q.qid}
          machine={machine}
          name={name}
          q={q}
          onSent={() => {
            setAnswered((a) => new Set([...a, q.qid]));
            setSent(true);
          }}
        />
      ))}
      {sent && <p className={c.progress} role="status">{copy.sent}</p>}
    </div>
  );
}

function Question({ machine, name, q, onSent }: { machine: string; name: string; q: VmQuestion; onSent: () => void }) {
  const answer = useVmChange(machine, name);
  const [words, setWords] = useState("");
  const [said, setSaid] = useState<string | undefined>(undefined);
  const send = (text: string) => {
    setSaid(text);
    void answer.change("proxmox.answer", { machine, qid: q.qid, answer: text }, "questions").then((ok) => {
      if (ok) onSent();
      else setSaid(undefined);
    });
  };
  return (
    <fieldset className={s.ask}>
      <legend className={s.askText}>{q.question}</legend>
      {said !== undefined && answer.busy ? (
        <Slow text={copy.youSaid(said)} />
      ) : (
        <>
          {q.options.length > 0 && (
            <div className={c.buttons}>
              {q.options.map((o, i) => (
                <button key={o} type="button" className={i === 0 ? c.primary : c.small} onClick={() => { send(o); }}>
                  {o}
                </button>
              ))}
            </div>
          )}
          <div className={s.answerRow}>
            <label className={c.label}>
              {copy.yourAnswer}
              <input className={c.input} value={words} onChange={(e) => { setWords(e.target.value); }} />
            </label>
            <button type="button" className={c.quiet} disabled={!words.trim()} onClick={() => { send(words.trim()); }}>
              {copy.answer}
            </button>
          </div>
        </>
      )}
      {answer.error && <p className={c.error} role="alert">{answer.error}</p>}
    </fieldset>
  );
}

/** The rarer things, behind one More: look over every VM, alerts, a word to the helper. */
function MoreVms({ machine, name }: { machine: string; name: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={c.foldSoft}>
      <div className={c.buttons}>
        <button type="button" className={c.quiet} aria-expanded={open} aria-label={copy.more(name)} onClick={() => { setOpen((o) => !o); }}>
          {common.more}
        </button>
      </div>
      {open && (
        <div className={c.foldSoft}>
          <Scout machine={machine} name={name} />
          <Alerts machine={machine} name={name} />
          <Tell machine={machine} name={name} />
        </div>
      )}
    </div>
  );
}

function Scout({ machine, name }: { machine: string; name: string }) {
  const scout = useScout(machine, name);
  const v = scout.view;
  return (
    <div className={c.foldSoft}>
      <div className={c.buttons}>
        <Press className={c.small} busy={scout.busy} busyLabel={copy.lookingOver} onPress={scout.start}>
          {copy.lookOver}
        </Press>
      </div>
      {v.phase === "starting" && <Slow text={copy.starting} />}
      {v.phase === "running" && (
        <p className={c.progress} role="status">
          {copy.lookedAt(v.state.done ?? 0, v.state.total ?? 0, v.state.current_name ?? "")}
        </p>
      )}
      {v.phase === "done" && (
        <>
          <p className={c.good} role="status">{copy.lookedAll(v.total)}</p>
          {v.results.length > 0 && (
            <ul className={c.list} aria-label={copy.found}>
              {v.results.map((r, i) => (
                <li key={`${String(r.vmid ?? i)}:${r.name}`} className={c.item}>
                  <span className={c.itemName}>{r.name}</span>
                  {r.ok || !r.error ? <span className={c.itemSub}>{r.summary}</span> : <span className={c.error}>{r.error}</span>}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {v.phase === "ended" && <p className={c.error} role="alert">{v.text}</p>}
    </div>
  );
}

function Alerts({ machine, name }: { machine: string; name: string }) {
  const { rules, error, retry } = usePinged(machine, name, true);
  const [adding, setAdding] = useState(false);
  return (
    <div className={c.foldSoft}>
      <span className={c.subhead}>{copy.alerts}</span>
      <p className={c.hint}>{copy.alertsHint(name)}</p>
      {error && (
        <>
          <p className={c.error} role="alert">{error}</p>
          <div className={c.buttons}>
            <button type="button" className={c.small} onClick={retry}>
              {machines.tryAgain}
            </button>
          </div>
        </>
      )}
      {rules && rules.length === 0 && <p className={c.hint}>{copy.noAlerts}</p>}
      {rules && rules.length > 0 && (
        <ul className={c.list} aria-label={copy.alerts}>
          {rules.map((r) => (
            <RuleItem key={r.id} machine={machine} name={name} rule={r} />
          ))}
        </ul>
      )}
      <div className={c.buttons}>
        <button type="button" className={c.small} aria-expanded={adding} onClick={() => { setAdding((a) => !a); }}>
          {copy.addAlert}
        </button>
      </div>
      {adding && <AddAlert machine={machine} name={name} onDone={() => { setAdding(false); }} />}
    </div>
  );
}

const ruleWhen = (r: PingedRule): string => {
  const t = (r.trigger ?? {}) as Record<string, unknown>;
  return typeof t.time === "string" ? t.time : typeof t.condition === "string" ? t.condition : "";
};

function RuleItem({ machine, name, rule }: { machine: string; name: string; rule: PingedRule }) {
  const remove = useVmChange(machine, name);
  const line = copy.ruleLine([rule.enabled ? "" : copy.off, copy.ruleThen(ruleWhen(rule), rule.action)]);
  return (
    <li className={c.item}>
      <div className={c.itemHead}>
        <div className={c.itemText}>
          <span className={c.itemName}>{rule.name}</span>
          <span className={c.itemSub}>{line}</span>
        </div>
        <div className={c.buttons}>
          <Press
            className={c.quiet}
            busy={remove.busy}
            busyLabel={copy.removing}
            label={copy.removeThing(rule.name)}
            onPress={() => { void remove.change("proxmox.pinged_remove", { machine, rule_id: rule.id }, "pinged"); }}
          >
            {copy.remove}
          </Press>
        </div>
      </div>
      {remove.error && <p className={c.error} role="alert">{remove.error}</p>}
    </li>
  );
}

type When = "condition" | "schedule";

function AddAlert({ machine, name, onDone }: { machine: string; name: string; onDone: () => void }) {
  const add = useVmChange(machine, name);
  const [title, setTitle] = useState("");
  const [when, setWhen] = useState<When>("condition");
  const [condition, setCondition] = useState("");
  const [time, setTime] = useState("");
  const [action, setAction] = useState("");
  const trigger = when === "schedule" ? time : condition.trim();
  const ready = !!title.trim() && !!action.trim() && !!trigger;
  return (
    <fieldset className={c.form}>
      <legend className={srOnly}>{copy.addAlert}</legend>
      <label className={c.label}>
        {copy.ruleName}
        <input className={c.input} value={title} onChange={(e) => { setTitle(e.target.value); }} />
      </label>
      <span className={c.subhead} aria-hidden="true">{copy.when}</span>
      <Segmented
        label={copy.when}
        options={[
          { id: "condition", label: copy.whenChoices.condition },
          { id: "schedule", label: copy.whenChoices.schedule },
        ]}
        value={when}
        onChange={setWhen}
      />
      {when === "schedule" ? (
        <label className={c.label}>
          {copy.time}
          <input type="time" className={c.input} value={time} onChange={(e) => { setTime(e.target.value); }} />
        </label>
      ) : (
        <label className={c.label}>
          {copy.condition}
          <input className={c.input} value={condition} onChange={(e) => { setCondition(e.target.value); }} />
        </label>
      )}
      <label className={c.label}>
        {copy.then}
        <input className={c.input} value={action} onChange={(e) => { setAction(e.target.value); }} />
      </label>
      <div className={c.buttons}>
        <Press
          className={c.primary}
          busy={add.busy}
          busyLabel={copy.adding}
          disabled={!ready}
          onPress={() => {
            const params = when === "schedule" ? { machine, name: title.trim(), action: action.trim(), time } : { machine, name: title.trim(), action: action.trim(), condition: trigger };
            void add.change("proxmox.pinged_add", params, "pinged").then((ok) => {
              if (ok) onDone();
            });
          }}
        >
          {copy.addIt}
        </Press>
      </div>
      {add.busy && <Slow text={copy.adding} />}
      {add.error && <p className={c.error} role="alert">{add.error}</p>}
    </fieldset>
  );
}

function Tell({ machine, name }: { machine: string; name: string }) {
  const tell = useVmChange(machine, name);
  const [text, setText] = useState("");
  const [sent, setSent] = useState(false);
  return (
    <div className={c.foldSoft}>
      <div className={s.answerRow}>
        <label className={c.label}>
          {copy.tell(name)}
          <input className={c.input} value={text} onChange={(e) => { setText(e.target.value); setSent(false); }} />
        </label>
        <Press
          className={c.small}
          busy={tell.busy}
          busyLabel={copy.sending}
          disabled={!text.trim()}
          onPress={() => {
            void tell.change("proxmox.send_directive", { machine, text: text.trim() }, "questions").then((ok) => {
              if (!ok) return;
              setText("");
              setSent(true);
            });
          }}
        >
          {copy.send}
        </Press>
      </div>
      {tell.busy && <Slow text={copy.sending} />}
      {sent && <p className={c.progress} role="status">{copy.sent}</p>}
      {tell.error && <p className={c.error} role="alert">{tell.error}</p>}
    </div>
  );
}
