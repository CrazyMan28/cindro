/**
 * Texts (P09): whether a bot answers texts to your number, and which line. Sending through your
 * own phone's SIM is the phone app's (A06).
 */
import { useQueryClient } from "@tanstack/react-query";
import { useId } from "react";
import { phoneWords as copy } from "../../../copy/strings";
import { qk } from "../../../query/keys";
import { hasLine, lineName, phoneRefusal, PHONE_PATHS, smsAgent, useCallSettings, usePhoneApi, usePhoneWrite } from "../../../services/phone";
import * as c from "../connected/connected.css";
import { Fold } from "../safety/parts";
import * as s from "./phone.css";

const w = copy.texts;

export function TextsFold({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const client = useQueryClient();
  const q = usePhoneApi(PHONE_PATHS.sms);
  const settings = useCallSettings();
  const write = usePhoneWrite();
  const id = useId();
  const sms = smsAgent(q.data);
  const lines = settings.data?.bots.filter(hasLine) ?? [];
  const nameOf = (ext: string) => lines.find((b) => b.extension === ext)?.name ?? copy.who.lineOf(ext);
  let line: string | undefined;
  if (sms) line = sms.enabled ? w.on(nameOf(sms.extension)) : w.off;
  else if (q.error) line = phoneRefusal(q.error);
  return (
    <Fold row="calls-texts" title={w.title} line={line} open={open} onToggle={onToggle} onRetry={() => { void client.invalidateQueries({ queryKey: qk.phoneApi(PHONE_PATHS.sms) }); }}>
      {sms ? (
        <>
          <div className={s.toggleRow}>
            <div className={s.toggleText}>
              <span className={s.toggleName}>{w.answer}</span>
              <span className={c.hint}>{w.hint}</span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={sms.enabled}
              aria-label={w.answer}
              aria-disabled={write.busy || undefined}
              className={c.switchTrack}
              onClick={() => { if (!write.busy) void write.write("POST", PHONE_PATHS.sms, { enabled: !sms.enabled }); }}
            >
              <span className={c.switchKnob} />
            </button>
          </div>
          {sms.enabled && lines.length > 0 && (
            <div className={c.label}>
              <label htmlFor={id}>{w.which}</label>
              <select id={id} className={c.input} value={sms.extension} onChange={(e) => { void write.write("POST", PHONE_PATHS.sms, { extension: e.target.value }); }}>
                {lines.map((b) => (
                  <option key={b.extension} value={b.extension}>
                    {`${lineName(b)} · ${copy.who.lineOf(b.extension)}`}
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
        </>
      ) : (
        <p className={c.hint}>{line}</p>
      )}
    </Fold>
  );
}
