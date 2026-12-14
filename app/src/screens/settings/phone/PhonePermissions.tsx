/**
 * Phone permissions (P09): what a bot may do on a call or with your phone, in Core's order and the
 * app's words, each with its name in sight. Unknown callers (`answer_calls`) is set in Screening
 * only. A change may wait for your OK, and the phone asks for a fingerprint first; how it went
 * shows beside its row. Arrow keys move between choices, a press chooses. Core sends no event
 * for these, so each change reads them again. Reset to defaults says what it does first.
 */
import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useId, useState } from "react";
import { phoneWords as copy } from "../../../copy/strings";
import type { Capability } from "../../../protocol/contractA/methods/phone";
import { qk } from "../../../query/keys";
import { choiceWords, permName, phoneRefusal, usePhonePolicy, usePolicyReset, usePolicySet } from "../../../services/phone";
import { Segmented } from "../../../ui/Segmented";
import * as c from "../connected/connected.css";
import { Fold, Said } from "../safety/parts";
import * as s from "./phone.css";

const w = copy.perms;
/** Set in Screening, so it's never a second control here. */
const SCREENING = "answer_calls";

export function PhonePermissionsFold({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const client = useQueryClient();
  const policy = usePhonePolicy();
  const set = usePolicySet();
  const reset = usePolicyReset();
  const [asking, setAsking] = useState(false);
  const [changed, setChanged] = useState<string | undefined>(undefined);
  const caps = (policy.data?.capabilities ?? []).filter((x) => x.id !== SCREENING);
  let line: string | undefined;
  if (policy.data) line = w.line(caps.length);
  else if (policy.error) line = phoneRefusal(policy.error);
  return (
    <Fold variant="inner" row="calls-permissions" title={w.title} line={line} open={open} onToggle={onToggle} onRetry={() => { void client.invalidateQueries({ queryKey: qk.phonePolicy() }); }}>
      <p className={c.hint}>{w.hint}</p>
      <ul className={c.list} aria-label={w.title}>
        {caps.map((cap) => (
          <Permission
            key={cap.id}
            cap={cap}
            said={changed === cap.id ? <Said outcome={set.outcome} onAgain={set.again} /> : null}
            onChange={(v) => {
              if (set.busy) return;
              setChanged(cap.id);
              void set.run({ id: cap.id, value: v });
            }}
          />
        ))}
      </ul>
      {!asking ? (
        <div className={c.buttons}>
          <button type="button" className={c.quiet} onClick={() => { setAsking(true); }}>
            {w.reset}
          </button>
        </div>
      ) : (
        <>
          <p className={c.line}>{w.resetEffect}</p>
          <div className={c.buttons}>
            <button
              type="button"
              className={c.danger}
              aria-disabled={reset.busy || undefined}
              onClick={() => {
                if (reset.busy) return;
                setAsking(false);
                void reset.run({});
              }}
            >
              {w.resetNow}
            </button>
            <button type="button" className={c.quiet} onClick={() => { setAsking(false); }}>
              {copy.cancel}
            </button>
          </div>
        </>
      )}
      <Said outcome={reset.outcome} onAgain={reset.again} />
    </Fold>
  );
}

function Permission({ cap, said, onChange }: { cap: Capability; said: ReactNode; onChange: (v: string) => void }) {
  const nameId = useId();
  const name = permName(cap.id, cap.label);
  const choices = cap.choiceLabels.length > 0 ? cap.choiceLabels : cap.choices.map((v) => ({ value: v, label: v }));
  return (
    <li className={s.perm}>
      <span id={nameId} className={s.fieldName}>
        {name}
      </span>
      <Segmented<string>
        label={name}
        labelledBy={nameId}
        manual
        full
        options={choices.map((ch) => ({ id: ch.value, label: choiceWords(ch.value, ch.label) }))}
        value={cap.value}
        onChange={onChange}
      />
      {said}
    </li>
  );
}
