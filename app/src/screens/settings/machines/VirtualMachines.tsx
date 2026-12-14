/**
 * A remote machine's Virtual machines (P05, proxmox.*): asked only when you press Check (each
 * call runs on the machine and can take a minute). Each VM can be restarted (after saying what
 * that does) or left alone; below are the agent's questions, Look over every VM, Pinged rules and
 * a line to tell the agent something.
 */
import { useState } from "react";
import { connected as common, machines } from "../../../copy/strings";
import type { PingedRule, Vm, VmQuestion } from "../../../protocol/contractA/methods/machines";
import { usePinged, useScout, useVmChange, useVmQuestions, useVms } from "../../../services/machines";
import { Segmented } from "../../../ui/Segmented";
import * as c from "../connected/connected.css";
import * as s from "./machines.css";

const copy = machines.vms;

export function VirtualMachines({ machine, name }: { machine: string; name: string }) {
  const [on, setOn] = useState(false);
  const { vms, asking, error } = useVms(machine, on);
  return (
    <div className={c.fold}>
      {!on && (
        <div className={c.buttons}>
          <button type="button" className={c.small} onClick={() => { setOn(true); }}>
            {copy.check(name)}
          </button>
        </div>
      )}
      {asking && <p className={c.waiting} role="status" aria-busy="true">{copy.asking(name)}</p>}
      {error && <p className={c.error} role="alert">{error}</p>}
      {vms && (
        <>
          <span className={c.subhead}>{copy.on(name)}</span>
          {vms.length === 0 ? (
            <p className={c.hint}>{copy.none}</p>
          ) : (
            <VmList machine={machine} name={name} vms={vms} />
          )}
          <Questions machine={machine} />
          <Scout machine={machine} />
          <Pinged machine={machine} />
          <Tell machine={machine} name={name} />
        </>
      )}
    </div>
  );
}

function VmList({ machine, name, vms }: { machine: string; name: string; vms: Vm[] }) {
  const alone = useVmChange(machine);
  const leave = (vm: Vm, yes: boolean) => {
    const now = vms.filter((v) => v.blocklisted).map((v) => v.vmid);
    const vmids = yes ? [...now.filter((id) => id !== vm.vmid), vm.vmid] : now.filter((id) => id !== vm.vmid);
    void alone.change("proxmox.set_blocklist", { machine, vmids }, "vms");
  };
  return (
    <>
      <ul className={c.list} aria-label={copy.on(name)}>
        {vms.map((vm) => (
          <VmItem key={vm.vmid} machine={machine} machineName={name} vm={vm} onLeave={(yes) => { leave(vm, yes); }} busy={alone.busy} />
        ))}
      </ul>
      <p className={c.hint}>{copy.leaveHint}</p>
      {alone.error && <p className={c.error} role="alert">{alone.error}</p>}
    </>
  );
}

function VmItem({ machine, machineName, vm, onLeave, busy }: { machine: string; machineName: string; vm: Vm; onLeave: (yes: boolean) => void; busy: boolean }) {
  const restart = useVmChange(machine);
  const [asking, setAsking] = useState(false);
  const [done, setDone] = useState(false);
  const label = vm.name || String(vm.vmid);
  const state = copy.state[vm.status] ?? vm.status;
  return (
    <li className={c.item}>
      <div className={c.itemHead}>
        <div className={c.itemText}>
          <h6 className={c.itemName}>{label}</h6>
          <span className={c.itemSub}>{copy.sub(state, vm.cpu_pct, vm.mem_pct)}</span>
          {vm.pending_restart && <span className={c.itemSub}>{copy.restartPending}</span>}
        </div>
        <div className={c.buttons}>
          <button type="button" className={c.quiet} aria-expanded={asking} onClick={() => { setAsking((a) => !a); setDone(false); }}>
            {copy.restartThing(label)}
          </button>
        </div>
      </div>
      <label className={c.tick}>
        <input type="checkbox" className={c.tickBox} checked={vm.blocklisted} disabled={busy} onChange={(e) => { onLeave(e.target.checked); }} />
        {copy.leaveAlone(label)}
      </label>
      {asking && (
        <div className={c.fold}>
          <p className={c.line}>{copy.restartWill(label, machineName)}</p>
          <div className={c.buttons}>
            <button
              type="button"
              className={c.danger}
              disabled={restart.busy}
              onClick={() => {
                void restart.change("proxmox.restart_vm", { machine, vmid: vm.vmid }, "vms").then((ok) => {
                  if (!ok) return;
                  setAsking(false);
                  setDone(true);
                });
              }}
            >
              {copy.restart}
            </button>
            <button type="button" className={c.quiet} onClick={() => { setAsking(false); }}>
              {common.cancel}
            </button>
          </div>
        </div>
      )}
      {done && <p className={c.good} role="status">{copy.restarted(label)}</p>}
      {restart.error && <p className={c.error} role="alert">{restart.error}</p>}
    </li>
  );
}

function Questions({ machine }: { machine: string }) {
  const questions = useVmQuestions(machine, true);
  if (questions.length === 0) return null;
  return (
    <div className={c.fold}>
      <span className={c.subhead}>{copy.questions}</span>
      {questions.map((q) => (
        <Question key={q.qid} machine={machine} q={q} />
      ))}
    </div>
  );
}

function Question({ machine, q }: { machine: string; q: VmQuestion }) {
  const answer = useVmChange(machine);
  const [words, setWords] = useState("");
  const send = (text: string) => {
    void answer.change("proxmox.answer", { machine, qid: q.qid, answer: text }, "questions");
  };
  return (
    <fieldset className={c.form}>
      <legend className={c.legend}>{q.question}</legend>
      {q.options.length > 0 && (
        <div className={c.buttons}>
          {q.options.map((o) => (
            <button key={o} type="button" className={c.small} disabled={answer.busy} onClick={() => { send(o); }}>
              {o}
            </button>
          ))}
        </div>
      )}
      <div className={s.answerRow}>
        <input className={c.input} aria-label={copy.yourAnswer} value={words} onChange={(e) => { setWords(e.target.value); }} />
        <button type="button" className={c.quiet} disabled={answer.busy || !words.trim()} onClick={() => { send(words.trim()); }}>
          {copy.answer}
        </button>
      </div>
      {answer.error && <p className={c.error} role="alert">{answer.error}</p>}
    </fieldset>
  );
}

function Scout({ machine }: { machine: string }) {
  const scout = useScout(machine);
  const st = scout.state;
  const running = st?.state === "running";
  return (
    <div className={c.fold}>
      <div className={c.buttons}>
        <button type="button" className={c.small} disabled={scout.busy || running} onClick={scout.start}>
          {copy.lookOver}
        </button>
      </div>
      {running && (
        <p className={c.waiting} role="status">
          {copy.lookedAt(st.done ?? 0, st.total ?? 0, st.current_name ?? "")}
        </p>
      )}
      {st?.state === "done" && <p className={c.good} role="status">{copy.lookedAll}</p>}
      {scout.error && <p className={c.error} role="alert">{scout.error}</p>}
    </div>
  );
}

function Pinged({ machine }: { machine: string }) {
  const rules = usePinged(machine, true);
  const remove = useVmChange(machine);
  const [adding, setAdding] = useState(false);
  return (
    <div className={c.fold}>
      <span className={c.subhead}>{copy.pinged}</span>
      <p className={c.hint}>{copy.pingedHint}</p>
      {rules && rules.length === 0 && <p className={c.hint}>{copy.noRules}</p>}
      {rules && rules.length > 0 && (
        <ul className={c.list} aria-label={copy.pinged}>
          {rules.map((r) => (
            <RuleItem key={r.id} rule={r} busy={remove.busy} onRemove={() => { void remove.change("proxmox.pinged_remove", { machine, rule_id: r.id }, "pinged"); }} />
          ))}
        </ul>
      )}
      {remove.error && <p className={c.error} role="alert">{remove.error}</p>}
      <div className={c.buttons}>
        <button type="button" className={c.small} aria-expanded={adding} onClick={() => { setAdding((a) => !a); }}>
          {copy.addRule}
        </button>
      </div>
      {adding && <AddRule machine={machine} onDone={() => { setAdding(false); }} />}
    </div>
  );
}

const ruleWhen = (r: PingedRule): string => {
  const t = (r.trigger ?? {}) as Record<string, unknown>;
  return typeof t.time === "string" ? t.time : typeof t.condition === "string" ? t.condition : "";
};

function RuleItem({ rule, busy, onRemove }: { rule: PingedRule; busy: boolean; onRemove: () => void }) {
  const when = ruleWhen(rule);
  return (
    <li className={c.item}>
      <div className={c.itemHead}>
        <div className={c.itemText}>
          <span className={c.itemName}>{rule.name}</span>
          <span className={c.itemSub}>{[when, rule.action].filter(Boolean).join(" → ")}</span>
        </div>
        <div className={c.buttons}>
          <button type="button" className={c.quiet} disabled={busy} aria-label={copy.removeThing(rule.name)} onClick={onRemove}>
            {copy.removeThing(rule.name)}
          </button>
        </div>
      </div>
    </li>
  );
}

type When = "condition" | "schedule";

function AddRule({ machine, onDone }: { machine: string; onDone: () => void }) {
  const add = useVmChange(machine);
  const [name, setName] = useState("");
  const [when, setWhen] = useState<When>("condition");
  const [condition, setCondition] = useState("");
  const [time, setTime] = useState("");
  const [action, setAction] = useState("");
  const trigger = when === "schedule" ? time : condition.trim();
  const ready = !!name.trim() && !!action.trim() && !!trigger;
  return (
    <fieldset className={c.form}>
      <legend className={c.legend}>{copy.addRule}</legend>
      <label className={c.label}>
        {copy.ruleName}
        <input className={c.input} value={name} onChange={(e) => { setName(e.target.value); }} />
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
        <button
          type="button"
          className={c.primary}
          disabled={add.busy || !ready}
          onClick={() => {
            const params = when === "schedule" ? { machine, name: name.trim(), action: action.trim(), time } : { machine, name: name.trim(), action: action.trim(), condition: trigger };
            void add.change("proxmox.pinged_add", params, "pinged").then((ok) => {
              if (ok) onDone();
            });
          }}
        >
          {copy.addIt}
        </button>
      </div>
      {add.error && <p className={c.error} role="alert">{add.error}</p>}
    </fieldset>
  );
}

function Tell({ machine, name }: { machine: string; name: string }) {
  const tell = useVmChange(machine);
  const [text, setText] = useState("");
  const [sent, setSent] = useState(false);
  return (
    <div className={c.fold}>
      <div className={s.answerRow}>
        <input className={c.input} aria-label={copy.tell(name)} placeholder={copy.tell(name)} value={text} onChange={(e) => { setText(e.target.value); setSent(false); }} />
        <button
          type="button"
          className={c.small}
          disabled={tell.busy || !text.trim()}
          onClick={() => {
            void tell.change("proxmox.send_directive", { machine, text: text.trim() }, "questions").then((ok) => {
              if (!ok) return;
              setText("");
              setSent(true);
            });
          }}
        >
          {copy.send}
        </button>
      </div>
      {sent && <p className={c.good} role="status">{copy.sent}</p>}
      {tell.error && <p className={c.error} role="alert">{tell.error}</p>}
    </div>
  );
}
