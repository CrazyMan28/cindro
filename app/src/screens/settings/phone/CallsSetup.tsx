/**
 * Set up calling (P09): Core's six setup steps in the app's own words, the Mistral key box inside
 * its step, the build command to copy when the phone server isn't built, "Let my other devices
 * call in", and Set up calling. Shared by Settings › Phone calls and the Turn on phone calls card.
 */
import { useEffect, useRef, useState } from "react";
import { phoneWords as copy } from "../../../copy/strings";
import { wait } from "../../../design/motion";
import { copyText, needsBuild, needsKey, useMistralKey, useSetupApply, useSetupState } from "../../../services/phone";
import type { SetupStep } from "../../../protocol/contractA/methods/phone";
import { SecureField, type SecureFieldHandle } from "../../../ui/SecureField";
import * as c from "../connected/connected.css";
import { Said } from "../safety/parts";
import * as s from "./phone.css";

export function CallsSetup() {
  const [watching, setWatching] = useState(false);
  const state = useSetupState(true, watching);
  const apply = useSetupApply();
  const [other, setOther] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => { clearTimeout(timer.current); }, []);
  const steps = state.data?.steps ?? [];
  const ready = state.data?.ready === true;
  const stillWatching = watching && !ready;

  const run = () => {
    if (apply.busy) return;
    void apply.run({ action: "apply", expose_tailnet: other });
    // Core sends no setup event: read again while the server starts and the bots join.
    setWatching(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { setWatching(false); }, wait("setupWatch"));
  };

  return (
    <div className={c.fold}>
      <ul className={c.list} aria-label={copy.setup.steps}>
        {steps.map((step) => (
          <Step key={step.id} step={step} />
        ))}
      </ul>
      {!ready && (
        <>
          <div className={s.toggleRow}>
            <div className={s.toggleText}>
              <span className={s.toggleName}>{copy.setup.otherDevices}</span>
              <span className={c.hint}>{copy.setup.otherDevicesHint}</span>
            </div>
            <button type="button" role="switch" aria-checked={other} aria-label={copy.setup.otherDevices} className={c.switchTrack} onClick={() => { setOther((o) => !o); }}>
              <span className={c.switchKnob} />
            </button>
          </div>
          <div className={c.buttons}>
            <button type="button" className={c.primary} aria-disabled={apply.busy || undefined} onClick={run}>
              {apply.busy || stillWatching ? copy.setup.running : copy.setup.run}
            </button>
          </div>
        </>
      )}
      <Said outcome={apply.outcome} onAgain={apply.again} savedWords={ready ? copy.setup.ready : copy.setup.running} />
    </div>
  );
}

function Step({ step }: { step: SetupStep }) {
  const name = copy.setup.step[step.id] ?? copy.setup.unknown;
  const fix = copy.setup.fix[step.id];
  return (
    <li className={s.step}>
      <span className={s.mark} data-ok={step.ok} aria-hidden="true" />
      <div className={s.stepBody}>
        <p className={s.stepName}>{name}</p>
        {!step.ok && fix && <p className={c.hint}>{fix}</p>}
        {needsKey(step) && <KeyBox />}
        {needsBuild(step) && <BuildCommand />}
      </div>
      <span className={step.ok ? c.badgeGood : c.badge}>{step.ok ? copy.setup.done : copy.setup.notYet}</span>
    </li>
  );
}

/** The key goes from the field to Core once, in a secure call; the field is empty after. */
function KeyBox() {
  const save = useMistralKey();
  const field = useRef<SecureFieldHandle>(null);
  const [filled, setFilled] = useState(false);
  const send = () => {
    if (save.busy || !filled) return;
    const key = field.current?.take() ?? "";
    if (key) void save.run({ patch: { api_keys: { mistral: key } } });
  };
  return (
    <div className={c.form}>
      <label className={c.label}>
        {copy.setup.key}
        <SecureField ref={field} label={copy.setup.key} onShape={(sh) => { setFilled(sh.length > 0); }} />
      </label>
      <div className={c.buttons}>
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
    <div className={c.buttons}>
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
