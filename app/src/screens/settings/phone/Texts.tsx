/**
 * Texts (P09): whether a bot answers texts to your number, and which line. Sending through your
 * own phone's SIM is the phone app's (A06).
 */
import { useQueryClient } from "@tanstack/react-query";
import { useId } from "react";
import { phoneWords as copy } from "../../../copy/strings";
import { qk } from "../../../query/keys";
import { hasLine, lineName, lineOption, PHONE_PATHS, refusalLine, smsAgent, useCallSettings, usePhoneApi, usePhoneWrite } from "../../../services/phone";
import * as c from "../connected/connected.css";
import { Fold } from "../safety/parts";
import { Refused } from "./NextStep";
import * as s from "./phone.css";
import { SwitchRow } from "./SwitchRow";

const w = copy.texts;

export function TextsFold({ open, onToggle, onGoSetup }: { open: boolean; onToggle: () => void; onGoSetup?: (() => void) | undefined }) {
  const client = useQueryClient();
  const q = usePhoneApi(PHONE_PATHS.sms);
  const settings = useCallSettings();
  const write = usePhoneWrite();
  const id = useId();
  const sms = smsAgent(q.data);
  const lines = settings.data?.bots.filter(hasLine) ?? [];
  const nameOf = (ext: string) => {
    const b = lines.find((x) => x.extension === ext);
    return b ? lineName(b) : copy.who.lineOf(ext);
  };
  const retry = () => { void client.invalidateQueries({ queryKey: qk.phoneApi(PHONE_PATHS.sms) }); };
  let line: string | undefined;
  if (sms) line = sms.enabled ? w.on(nameOf(sms.extension)) : w.off;
  else if (q.error) line = refusalLine(q.error);
  const known = sms ? lines.some((b) => b.extension === sms.extension) : false;
  return (
    <Fold variant="inner" row="calls-texts" title={w.title} line={line} open={open} onToggle={onToggle} onRetry={retry}>
      {sms ? (
        <>
          <SwitchRow name={w.answer} hint={w.hint} on={sms.enabled} busy={write.busy} onToggle={() => { void write.write("POST", PHONE_PATHS.sms, { enabled: !sms.enabled }); }} />
          {sms.enabled && lines.length > 0 && (
            <div className={s.field}>
              <label className={s.fieldName} htmlFor={id}>
                {w.which}
              </label>
              <select
                id={id}
                className={s.input}
                value={known ? sms.extension : ""}
                aria-disabled={write.busy || undefined}
                onChange={(e) => { if (!write.busy && e.target.value) void write.write("POST", PHONE_PATHS.sms, { extension: e.target.value }); }}
              >
                {!known && (
                  <option value="" disabled>
                    {copy.number.pickLine}
                  </option>
                )}
                {lines.map((b) => (
                  <option key={b.extension} value={b.extension}>
                    {lineOption(b)}
                  </option>
                ))}
              </select>
            </div>
          )}
          {write.error && (
            <p role="alert" className={c.error}>
              {write.error}
            </p>
          )}
          <p className={c.hint}>{w.simHint}</p>
        </>
      ) : (
        <Refused error={q.error} onGoSetup={onGoSetup} onRetry={retry} />
      )}
    </Fold>
  );
}
