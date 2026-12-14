/**
 * Set up calling (P09): Core's six setup steps in the app's own words, the Mistral key box inside
 * its step, the build command to copy when the phone server isn't built, "Let my other devices
 * call in", and Set up calling. Shared by Settings › Phone calls and the Turn on phone calls card,
 * which is `compact`: how far it got, only the steps that need you, the rest behind Show steps.
 *
 * Core sends no setup event, so once Set up calling applies (at once, or after your OK) the steps
 * are read again every 5 s until ready, for at most 60 s; a refusal never starts that.
 */
import { useQueryClient } from "@tanstack/react-query";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { phoneWords as copy } from "../../../copy/strings";
import { wait } from "../../../design/motion";
import type { SetupStep } from "../../../protocol/contractA/methods/phone";
import { qk } from "../../../query/keys";
import { copyText, isHeld, needsBuild, needsKey, phoneRefusal, stepsDone, useMistralKey, useSetupApply, useSetupState } from "../../../services/phone";
import type { Outcome } from "../../../services/safety";
import { SecureField, type SecureFieldHandle } from "../../../ui/SecureField";
import * as ui from "../../../ui/ui.css";
import * as c from "../connected/connected.css";
import { Said } from "../safety/parts";
import * as s from "./phone.css";
import { SwitchRow } from "./SwitchRow";

export function CallsSetup({ compact = false }: { compact?: boolean }) {
  const client = useQueryClient();
  const [watching, setWatching] = useState(false);
  const [gaveUp, setGaveUp] = useState(false);
  const [other, setOther] = useState(false);
  const [all, setAll] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const key = useRef<SecureFieldHandle>(null);
  useEffect(() => () => { clearTimeout(timer.current); }, []);
  const watch = useCallback(() => {
    setGaveUp(false);
    setWatching(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setWatching(false);
      setGaveUp(true);
    }, wait("setupWatch"));
  }, []);
  const ended = useCallback(
    (o: Outcome) => {
      if (o.kind === "saved") watch();
      else if (o.kind === "failed" && o.code === "mistral_key_missing") key.current?.focus();
    },
    [watch],
  );
  const apply = useSetupApply(ended);
  const state = useSetupState(true, watching);
  const steps = state.data?.steps ?? [];
  const ready = state.data?.ready === true;
  const setting = apply.busy || (watching && !ready);
  const keyMissing = steps.some(needsKey);

  if (state.error) {
    return (
      <div className={c.fold}>
        <p className={c.hint}>{isHeld(state.error) ? copy.heldHint : phoneRefusal(state.error)}</p>
        <div className={c.buttons}>
          <button type="button" className={c.small} onClick={() => { void client.invalidateQueries({ queryKey: qk.phoneSetup() }); }}>
            {isHeld(state.error) ? copy.readAgain : copy.tryAgain}
          </button>
        </div>
      </div>
    );
  }

  const run = () => {
    if (setting) return;
    setGaveUp(false);
    void apply.run({ action: "apply", expose_tailnet: other });
  };
  const mine = steps.filter((x) => needsKey(x) || needsBuild(x));

  return (
    <div className={c.fold}>
      {compact && ready && (
        <p className={c.good} role="status">
          {copy.card.ready}
        </p>
      )}
      {compact && !ready && state.data && (
        <div className={c.buttons}>
          <p className={c.line}>{copy.card.progress(stepsDone(steps), steps.length)}</p>
          <button type="button" className={c.quiet} aria-expanded={all} onClick={() => { setAll((a) => !a); }}>
            {all ? copy.card.hideSteps : copy.card.showSteps}
          </button>
        </div>
      )}
      {(!compact || all) && !(compact && ready) && (
        <ul className={c.list} aria-label={copy.setup.steps}>
          {steps.map((step) => (
            <Step key={step.id} step={step} keyRef={key} />
          ))}
        </ul>
      )}
      {compact && !all && !ready && mine.length > 0 && (
        <ul className={c.list}>
          {mine.map((step) => (
            <Step key={step.id} step={step} keyRef={key} />
          ))}
        </ul>
      )}
      {!ready && state.data && (
        <>
          <SwitchRow name={copy.setup.otherDevices} hint={copy.setup.otherDevicesHint} on={other} onToggle={() => { setOther((o) => !o); }} />
          {state.data.configured && <p className={c.hint}>{copy.setup.againOff}</p>}
          <div className={ui.stack}>
            <button type="button" className={c.primary} aria-disabled={setting || undefined} onClick={run}>
              {setting ? copy.setup.running : copy.setup.run}
            </button>
            {keyMissing && <span className={ui.footnote}>{copy.setup.keyFirstNote}</span>}
          </div>
        </>
      )}
      {apply.outcome.kind === "saved" ? (
        <>
          {ready && !compact && (
            <p className={c.good} role="status">
              {copy.setup.ready}
            </p>
          )}
          {gaveUp && !ready && (
            <p className={c.error} role="alert">
              {copy.setup.didntFinish}
            </p>
          )}
        </>
      ) : (
        <Said outcome={apply.outcome} onAgain={apply.again} />
      )}
    </div>
  );
}

function Step({ step, keyRef }: { step: SetupStep; keyRef: RefObject<SecureFieldHandle | null> }) {
  const name = copy.setup.step[step.id] ?? copy.setup.unknown;
  const fix = copy.setup.fix[step.id];
  return (
    <li className={s.step}>
      <div className={s.stepHead}>
        <div className={s.stepBody}>
          <p className={s.stepName}>{name}</p>
          {!step.ok && fix && <p className={c.hint}>{fix}</p>}
        </div>
        <span className={step.ok ? c.badgeGood : c.badge}>{step.ok ? copy.setup.done : copy.setup.notYet}</span>
      </div>
      {needsKey(step) && <KeyBox field={keyRef} />}
      {needsBuild(step) && <BuildCommand />}
    </li>
  );
}

/**
 * The key goes from the field to Core once, in a secure call; the field is empty after. The field
 * is the checklist's, so Set up calling can bring you back to it.
 */
function KeyBox({ field }: { field: RefObject<SecureFieldHandle | null> }) {
  const save = useMistralKey();
  const [filled, setFilled] = useState(false);
  const send = () => {
    if (save.busy || !filled) return;
    const value = field.current?.take() ?? "";
    if (value) void save.run({ patch: { api_keys: { mistral: value } } });
  };
  return (
    <div className={s.keyBox}>
      <div className={s.keyRow}>
        <span className={s.keyField}>
          <svg className={s.lock} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="5" y="11" width="14" height="10" rx="2" />
            <path d="M8 11V7a4 4 0 0 1 8 0v4" />
          </svg>
          <SecureField ref={field} label={copy.setup.key} onShape={(sh) => { setFilled(sh.length > 0); }} />
        </span>
        <button type="button" className={c.small} aria-disabled={save.busy || !filled || undefined} onClick={send}>
          {copy.setup.saveKey}
        </button>
      </div>
      <Said outcome={save.outcome} onAgain={save.again} savedWords={copy.setup.keySaved} canAgain={false} />
    </div>
  );
}

function BuildCommand() {
  const [copied, setCopied] = useState(false);
  return (
    <div className={s.commandBox}>
      <code className={s.command}>{copy.setup.buildCommand}</code>
      <button
        type="button"
        className={c.quiet}
        aria-label={copy.setup.copyCommand}
        onClick={() => { void copyText(copy.setup.buildCommand).then(setCopied); }}
      >
        {copied ? copy.setup.copied : copy.setup.copy}
      </button>
    </div>
  );
}
