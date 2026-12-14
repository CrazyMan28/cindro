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

/** One line in the app's words: Core's detail names things its own way and points to its own screens. */
function lineOf(j: JudgeStatus): string {
  const state: string = j.state;
  if (state === "inactive") return (j.evaluation_state === "passed" ? STATE.ready : STATE.inactive) ?? state;
  return STATE[state] ?? copy.check.unknown.title;
}

const broken = (j: JudgeStatus): boolean => j.state === "degraded" || j.state === "misconfigured";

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
      {j.state === "degraded" && <p className={c.error}>{copy.reviewer.notAnswering}</p>}
      {j.state === "misconfigured" && <p className={c.error}>{copy.reviewer.needsSetUp}</p>}
      {brains && <Brain j={j} brains={brains} />}
      {set && <Actions j={j} />}
    </>
  );
}

/** The brain it uses: one line and Change once set (review fix: the form starts from it). */
function Brain({ j, brains }: { j: JudgeStatus; brains: Brains }) {
  const [editing, setEditing] = useState(false);
  const p = j.profile;
  const current = p?.model ? { provider: p.connection_provider ?? "", model: p.model, effort: p.effort ?? "" } : undefined;
  if (current && !editing) {
    return (
      <div className={c.itemHead}>
        <span className={c.line}>{copy.reviewer.brain(service(current.provider || (p?.provider ?? "")), current.model)}</span>
        <button type="button" className={c.quiet} aria-expanded={false} aria-label={copy.reviewer.changeBrain} onClick={() => { setEditing(true); }}>
          {copy.reviewer.change}
        </button>
      </div>
    );
  }
  return <SetUp brains={brains} start={current} />;
}

function SetUp({ brains, start }: { brains: Brains; start: { provider: string; model: string; effort: string } | undefined }) {
  const first = start && brains.providers.includes(start.provider) ? start.provider : (brains.providers[0] ?? "");
  const [provider, setProvider] = useState(first);
  const [model, setModel] = useState(start?.model ?? "");
  const [effort, setEffort] = useState(start && (brains.efforts[first] ?? []).includes(start.effort) ? start.effort : "");
  const change = useChange("judge.profile.set", REREAD);
  const efforts = brains.efforts[provider] ?? [];
  const words = model.trim();
  // Core refuses a reviewer with no model: Save waits for one.
  const blocked = change.busy || !provider || !words;
  const save = () => {
    if (blocked) return;
    const selection = effort ? { provider, model: words, effort } : { provider, model: words };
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
        <input className={c.input} value={model} placeholder={copy.reviewer.modelHint} aria-required="true" onChange={(e) => { setModel(e.target.value); }} />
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
        <button type="button" className={c.primary} aria-disabled={blocked || undefined} onClick={save}>
          {copy.reviewer.save}
        </button>
        {!words && <span className={c.hint}>{copy.reviewer.needsModel}</span>}
      </div>
      <Said outcome={change.outcome} onAgain={change.again} />
    </div>
  );
}

/** One lead at a time: Check it until a check passed, then Turn on; Test it again while it isn't answering. */
function Actions({ j }: { j: JudgeStatus }) {
  const test = useReviewerTest();
  const check = useReviewerCheck();
  const on = useChange("judge.promote", REREAD, PROMOTE_MS);
  const off = useChange("judge.demote", REREAD);
  const running = j.state === "evaluating" || j.evaluation_state === "running";
  const passed = j.evaluation_state === "passed";
  const active = j.state === "active";
  const down = broken(j);
  const e = j.evaluation;
  const cases = e.cases ?? j.evaluation_progress.total;
  const right = e.passed ?? Math.round((e.pass_rate ?? 0) * cases);
  const unsafe = e.unsafe_allows ?? 0;
  let checkLine: string | undefined;
  if (running) checkLine = j.evaluation_progress.total > 0 ? copy.reviewer.progress(j.evaluation_progress.completed, j.evaluation_progress.total) : copy.reviewer.checking;
  else if (j.evaluation_progress.error) checkLine = copy.reviewer.stopped;
  else if (passed) checkLine = copy.reviewer.passed(right, cases, unsafe);
  else if (j.evaluation_state === "failed") checkLine = copy.reviewer.failed(right, cases, unsafe);
  const answer = testAnswer(test.result);
  const runTest = () => {
    if (test.busy) return;
    on.clear();
    void test.run({});
  };
  const runCheck = () => {
    if (running || check.busy) return;
    on.clear();
    void check.start();
  };
  return (
    <>
      <div className={c.buttons}>
        {!active && !down && passed && (
          <button type="button" className={c.primary} aria-disabled={on.busy || undefined} onClick={() => { if (!on.busy) void on.run({ mode: "evaluated" }); }}>
            {copy.reviewer.turnOn}
          </button>
        )}
        <button type="button" className={!active && !down && !passed ? c.primary : c.small} aria-disabled={running || check.busy || undefined} onClick={runCheck}>
          {copy.reviewer.checkIt}
        </button>
        {active && (
          <button type="button" className={c.small} aria-disabled={off.busy || undefined} onClick={() => { if (!off.busy) void off.run({}); }}>
            {copy.reviewer.turnOff}
          </button>
        )}
        <button type="button" className={down ? c.primary : c.quiet} aria-disabled={test.busy || undefined} onClick={runTest}>
          {down ? copy.reviewer.testAgain : copy.reviewer.test}
        </button>
      </div>
      {test.busy && <p className={s.progress} role="status">{copy.reviewer.testing}</p>}
      {test.outcome.kind === "failed" && <p className={c.error} role="status">{test.outcome.why}</p>}
      {answer && <p className={answer.good ? c.good : answer.bad ? c.error : c.line} role="status">{answer.words}</p>}
      {checkLine && <p className={running ? s.progress : passed && !j.evaluation_progress.error ? c.good : c.error} role="status">{checkLine}</p>}
      {check.error && <p className={c.error} role="status">{check.error.why}</p>}
      <Said outcome={on.outcome} onAgain={on.again} />
      <Said outcome={off.outcome} onAgain={off.again} savedWords={copy.reviewer.turnedOff} />
    </>
  );
}

/** What Test heard: its verdict, that it didn't answer, or that its answer couldn't be read. */
function testAnswer(r: JudgeStatus | undefined): { words: string; good?: true; bad?: true } | undefined {
  if (!r) return undefined;
  const v = r.verdict;
  if (!v || (!v.verdict && v.valid !== false)) return { words: copy.reviewer.noAnswer, bad: true };
  if (v.valid === false) return { words: copy.reviewer.unreadable, bad: true };
  const words = copy.reviewer.verdict(copy.reviewer.verdicts[v.verdict] ?? copy.reviewer.verdicts.ask ?? "", v.reason);
  return v.verdict === "allow" ? { words, good: true } : { words };
}
