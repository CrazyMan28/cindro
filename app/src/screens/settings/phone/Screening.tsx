/**
 * Screening (P09): what happens to callers you don't know (the `answer_calls` phone permission,
 * set only here), and under More, whether calls are screened through the phone line or the relay
 * puck.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { phoneWords as copy } from "../../../copy/strings";
import { qk } from "../../../query/keys";
import { phoneRefusal, PHONE_PATHS, screeningTransport, usePhoneApi, usePhonePolicy, usePhoneWrite, usePolicySet } from "../../../services/phone";
import { Segmented } from "../../../ui/Segmented";
import * as c from "../connected/connected.css";
import { Fold, Said } from "../safety/parts";
import { Refused } from "./NextStep";
import * as s from "./phone.css";

const w = copy.screening;
type Unknown = "screen_unknown" | "allowed_only";
type Through = "twilio" | "relay";

export function ScreeningFold({ open, onToggle, onGoSetup }: { open: boolean; onToggle: () => void; onGoSetup?: (() => void) | undefined }) {
  const client = useQueryClient();
  const policy = usePhonePolicy();
  const set = usePolicySet();
  const [more, setMore] = useState(false);
  const nameId = useId();
  const value = policy.data?.capabilities.find((x) => x.id === "answer_calls")?.value;
  const unknown: Unknown | undefined = value === "screen_unknown" || value === "allowed_only" ? value : undefined;
  let line: string | undefined;
  if (policy.data) line = unknown === "allowed_only" ? w.allowedOnly : w.screened;
  else if (policy.error) line = phoneRefusal(policy.error);
  return (
    <Fold variant="inner" row="calls-screening" title={w.title} line={line} open={open} onToggle={onToggle} onRetry={() => { void client.invalidateQueries({ queryKey: qk.phonePolicy() }); }}>
      <div className={s.field}>
        <span id={nameId} className={s.fieldName}>
          {w.unknown}
        </span>
        <Segmented<Unknown>
          label={w.unknown}
          labelledBy={nameId}
          full
          options={[
            { id: "screen_unknown", label: w.screen },
            { id: "allowed_only", label: w.only },
          ]}
          value={unknown}
          onChange={(v) => { if (!set.busy) void set.run({ id: "answer_calls", value: v }); }}
        />
      </div>
      <p className={c.hint}>{w.hint}</p>
      <Said outcome={set.outcome} onAgain={set.again} />
      <div className={c.buttons}>
        <button type="button" className={c.quiet} aria-expanded={more} onClick={() => { setMore((m) => !m); }}>
          {more ? copy.less : copy.more}
        </button>
      </div>
      {more && <Through onGoSetup={onGoSetup} />}
    </Fold>
  );
}

function Through({ onGoSetup }: { onGoSetup?: (() => void) | undefined }) {
  const client = useQueryClient();
  const q = usePhoneApi(PHONE_PATHS.screening);
  const write = usePhoneWrite();
  const nameId = useId();
  const now = screeningTransport(q.data);
  if (q.error) return <Refused error={q.error} onGoSetup={onGoSetup} onRetry={() => { void client.invalidateQueries({ queryKey: qk.phoneApi(PHONE_PATHS.screening) }); }} />;
  if (!q.data) return null;
  return (
    <>
      <div className={s.field}>
        <span id={nameId} className={s.fieldName}>
          {w.through}
        </span>
        <Segmented<Through>
          label={w.through}
          labelledBy={nameId}
          full
          options={[
            { id: "twilio", label: w.line },
            { id: "relay", label: w.puck },
          ]}
          value={now}
          onChange={(v) => { if (!write.busy) void write.write("POST", PHONE_PATHS.screening, { transport: v }); }}
        />
      </div>
      <p className={c.hint}>{w.puckHint}</p>
      {write.error && (
        <p role="alert" className={c.error}>
          {write.error}
        </p>
      )}
    </>
  );
}
