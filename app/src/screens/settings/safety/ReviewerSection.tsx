/**
 * Safety reviewer (P06): a second brain that okays safe grey-area steps so you're asked less.
 * Set up picks its brain (`judge.profile.set`, held like any security change); Test asks it about a
 * sample step; Check it runs Core's ten cases (progress read every 2 s: no event); Turn on is an
 * ask once a check passed; Turn off is at once.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { howItWorks, safety as copy } from "../../../copy/strings";
import type { JudgeStatus } from "../../../protocol/contractA/methods/safety";
import { qk } from "../../../query/keys";
import { type Brains, useBrains } from "../../../services/howitworks";
import { PROMOTE_MS, useChange, useReviewer, useReviewerCheck, useReviewerTest } from "../../../services/safety";
import * as c from "../connected/connected.css";
import { Fold, Said } from "./parts";
import * as s from "./safety.css";

const service = (id: string) => howItWorks.brain.services[id] ?? id;
const REREAD = [qk.judge(), qk.safety()] as const;

const STATE: Readonly<Record<string, string>> = copy.reviewer.state;

function lineOf(j: JudgeStatus): string {
  const state: string = j.state;
  if (state === "inactive") return (j.evaluation_state === "passed" ? STATE.ready : STATE.inactive) ?? state;
  const detail: string = j.detail;
  return STATE[state] ?? (detail || state);
}

export function ReviewerSection({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const j = useReviewer();
  const client = useQueryClient();
  return (
    <Fold
      row="reviewer"
      title={copy.titles.reviewer}
      line={j ? lineOf(j) : undefined}
      open={open}
      onToggle={onToggle}
      onRetry={() => { void client.invalidateQueries({ queryKey: qk.judge() }); }}
    >
      {j && <Reviewer j={j} />}
    </Fold>
  );
}

function Reviewer({ j }: { j: JudgeStatus }) {
  const brains = useBrains();
  const set = j.state !== "unconfigured";
  return (
    <>
      <p className={c.hint}>{copy.reviewer.why}</p>
      {(j.state === "misconfigured" || j.state === "degraded") && j.detail && <p className={c.error}>{j.detail}</p>}
      {brains && <SetUp brains={brains} />}
      {set && <Actions j={j} />}
    </>
  );
}

function SetUp({ brains }: { brains: Brains }) {
  const [provider, setProvider] = useState(brains.providers[0] ?? "");
  const [model, setModel] = useState("");
  const [effort, setEffort] = useState("");
  const change = useChange("judge.profile.set", REREAD);
  const efforts = brains.efforts[provider] ?? [];
  const save = () => {
    if (change.busy || !provider) return;
    const selection = effort ? { provider, model: model.trim(), effort } : { provider, model: model.trim() };
    void change.run({ selection });
  };
  return (
    <div className={c.form}>
      <label className={c.label}>
        {copy.reviewer.service}
        <select
          className={s.select}
          value={provider}
          onChange={(e) => {
            setProvider(e.target.value);
            if (!(brains.efforts[e.target.value] ?? []).includes(effort)) setEffort("");
          }}
        >
          {brains.providers.map((id) => (
            <option key={id} value={id}>
              {service(id)}
            </option>
          ))}
        </select>
      </label>
      <label className={c.label}>
        {copy.reviewer.model}
        <input className={c.input} value={model} placeholder={copy.reviewer.modelHint} onChange={(e) => { setModel(e.target.value); }} />
      </label>
      {efforts.length > 0 && (
        <label className={c.label}>
          {copy.reviewer.effort}
          <select className={s.select} value={effort} onChange={(e) => { setEffort(e.target.value); }}>
            <option value="">{copy.reviewer.effortDefault}</option>
            {efforts.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className={c.buttons}>
        <button type="button" className={c.primary} aria-disabled={change.busy || !provider || undefined} onClick={save}>
          {copy.reviewer.save}
        </button>
      </div>
      <Said outcome={change.outcome} onAgain={change.again} />
    </div>
  );
}

function Actions({ j }: { j: JudgeStatus }) {
  const test = useReviewerTest();
  const check = useReviewerCheck();
  const on = useChange("judge.promote", REREAD, PROMOTE_MS);
  const off = useChange("judge.demote", REREAD);
  const running = j.state === "evaluating" || j.evaluation_state === "running";
  const pct = Math.round((j.evaluation.pass_rate ?? 0) * 100);
  const v = test.result?.verdict;
  let checkLine: string | undefined;
  if (running) checkLine = j.evaluation_progress.total > 0 ? copy.reviewer.progress(j.evaluation_progress.completed, j.evaluation_progress.total) : copy.reviewer.checking;
  else if (j.evaluation_state === "passed") checkLine = copy.reviewer.passed(pct);
  else if (j.evaluation_state === "failed") checkLine = copy.reviewer.failed(pct);
  const onFailed = on.outcome.kind === "failed" && on.outcome.code === "eval_required";
  return (
    <>
      <div className={c.buttons}>
        <button type="button" className={c.small} aria-disabled={test.busy || undefined} onClick={() => { if (!test.busy) void test.run({}); }}>
          {copy.reviewer.test}
        </button>
        <button type="button" className={c.small} aria-disabled={running || check.busy || undefined} onClick={() => { if (!running && !check.busy) void check.start(); }}>
          {copy.reviewer.checkIt}
        </button>
        {j.state === "active" ? (
          <button type="button" className={c.small} aria-disabled={off.busy || undefined} onClick={() => { if (!off.busy) void off.run({}); }}>
            {copy.reviewer.turnOff}
          </button>
        ) : (
          <button type="button" className={c.primary} aria-disabled={on.busy || undefined} onClick={() => { if (!on.busy) void on.run({ mode: "evaluated" }); }}>
            {copy.reviewer.turnOn}
          </button>
        )}
      </div>
      {test.busy && <p className={s.progress} role="status">{copy.reviewer.testing}</p>}
      {test.outcome.kind === "failed" && <p className={c.error} role="status">{test.outcome.why}</p>}
      {v && <p className={v.verdict === "allow" ? c.good : c.line} role="status">{copy.reviewer.verdict(copy.reviewer.verdicts[v.verdict] ?? v.verdict, v.reason)}</p>}
      {checkLine && <p className={running ? s.progress : j.evaluation_state === "passed" ? c.good : c.error} role="status">{checkLine}</p>}
      {check.error && <p className={c.error} role="status">{check.error.why}</p>}
      {onFailed ? <p className={c.error} role="status">{copy.reviewer.checkFirst}</p> : <Said outcome={on.outcome} onAgain={on.again} />}
      <Said outcome={off.outcome} onAgain={off.again} savedWords={copy.reviewer.turnedOff} />
    </>
  );
}
