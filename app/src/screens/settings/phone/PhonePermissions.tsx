/**
 * Phone permissions (P09): what a bot may do on a call or with your phone, in Core's order and the
 * app's words. A change may wait for your OK, and the phone asks for a fingerprint first. Core
 * sends no event for these, so each change reads them again. Reset to defaults says what it does
 * first.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { phoneWords as copy } from "../../../copy/strings";
import { qk } from "../../../query/keys";
import { choiceWords, permName, phoneRefusal, usePhonePolicy, usePolicyReset, usePolicySet } from "../../../services/phone";
import { Segmented } from "../../../ui/Segmented";
import * as c from "../connected/connected.css";
import { Fold, Said } from "../safety/parts";
import * as s from "./phone.css";

const w = copy.perms;

export function PhonePermissionsFold({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const client = useQueryClient();
  const policy = usePhonePolicy();
  const set = usePolicySet();
  const reset = usePolicyReset();
  const [asking, setAsking] = useState(false);
  const caps = policy.data?.capabilities ?? [];
  let line: string | undefined;
  if (policy.data) line = w.line(caps.length);
  else if (policy.error) line = phoneRefusal(policy.error);
  return (
    <Fold row="calls-permissions" title={w.title} line={line} open={open} onToggle={onToggle} onRetry={() => { void client.invalidateQueries({ queryKey: qk.phonePolicy() }); }}>
      <p className={c.hint}>{w.hint}</p>
      <ul className={c.list} aria-label={w.title}>
        {caps.map((cap) => (
          <li key={cap.id} className={s.perm}>
            <Segmented<string>
              label={permName(cap.id, cap.label)}
              options={(cap.choiceLabels.length > 0 ? cap.choiceLabels : cap.choices.map((v) => ({ value: v, label: v }))).map((ch) => ({ id: ch.value, label: choiceWords(ch.value, ch.label) }))}
              value={cap.value}
              onChange={(v) => { void set.run({ id: cap.id, value: v }); }}
            />
          </li>
        ))}
      </ul>
      <Said outcome={set.outcome} onAgain={set.again} />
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
