/**
 * Screening (P09): what happens to callers you don't know (the `answer_calls` phone permission),
 * and under More, whether calls are screened through the phone line or the relay puck.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { phoneWords as copy } from "../../../copy/strings";
import { qk } from "../../../query/keys";
import { phoneRefusal, PHONE_PATHS, screeningTransport, usePhoneApi, usePhonePolicy, usePhoneWrite, usePolicySet } from "../../../services/phone";
import { Segmented } from "../../../ui/Segmented";
import * as c from "../connected/connected.css";
import { Fold, Said } from "../safety/parts";

const w = copy.screening;
type Unknown = "screen_unknown" | "allowed_only";
type Through = "twilio" | "relay";

export function ScreeningFold({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const client = useQueryClient();
  const policy = usePhonePolicy();
  const set = usePolicySet();
  const [more, setMore] = useState(false);
  const value = policy.data?.capabilities.find((x) => x.id === "answer_calls")?.value;
  const unknown: Unknown | undefined = value === "screen_unknown" || value === "allowed_only" ? value : undefined;
  let line: string | undefined;
  if (policy.data) line = unknown === "allowed_only" ? w.allowedOnly : w.screened;
  else if (policy.error) line = phoneRefusal(policy.error);
  return (
    <Fold row="calls-screening" title={w.title} line={line} open={open} onToggle={onToggle} onRetry={() => { void client.invalidateQueries({ queryKey: qk.phonePolicy() }); }}>
      <Segmented<Unknown>
        label={w.unknown}
        options={[
          { id: "screen_unknown", label: w.screen },
          { id: "allowed_only", label: w.only },
        ]}
        value={unknown}
        onChange={(v) => { void set.run({ id: "answer_calls", value: v }); }}
      />
      <p className={c.hint}>{w.hint}</p>
      <Said outcome={set.outcome} onAgain={set.again} />
      <div className={c.buttons}>
        <button type="button" className={c.quiet} aria-expanded={more} onClick={() => { setMore((m) => !m); }}>
          {copy.more}
        </button>
      </div>
      {more && <Through />}
    </Fold>
  );
}

function Through() {
  const q = usePhoneApi(PHONE_PATHS.screening);
  const write = usePhoneWrite();
  const now = screeningTransport(q.data);
  if (q.error) return <p className={c.hint}>{phoneRefusal(q.error)}</p>;
  if (!q.data) return null;
  return (
    <>
      <Segmented<Through>
        label={w.through}
        options={[
          { id: "twilio", label: w.line },
          { id: "relay", label: w.puck },
        ]}
        value={now}
        onChange={(v) => { void write.write("POST", PHONE_PATHS.screening, { transport: v }); }}
      />
      <p className={c.hint}>{w.puckHint}</p>
      {write.error && (
        <p role="alert" className={c.error}>
          {write.error}
        </p>
      )}
    </>
  );
}
