/**
 * Phone number (P09, Core's computer only): Twilio's Account SID and Auth token from two hidden
 * fields, sent once in one secure call, with the Twilio number and the public address; Test; which
 * line answers the number; and the verified numbers. Once Twilio is saved it folds to one line
 * with Change. A save sends only what changed (Core clears a key sent as ""), and the form only
 * shows once Core has said what's saved. A verify code lives only in this fold's state.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import { phoneWords as copy } from "../../../copy/strings";
import { qk } from "../../../query/keys";
import {
  dialable,
  hasLine,
  lineOption,
  phoneRefusal,
  PHONE_PATHS,
  toCheck,
  twilioPatch,
  type TwilioSaved,
  useCallerIds,
  useCallSettings,
  usePhoneApi,
  usePhoneConfig,
  usePhoneWrite,
  useTwilioSave,
  useTwilioTest,
  useVerify,
} from "../../../services/phone";
import { SecureField, type SecureFieldHandle } from "../../../ui/SecureField";
import * as c from "../connected/connected.css";
import { Fold, Said } from "../safety/parts";
import { Refused } from "./NextStep";
import * as s from "./phone.css";

const w = copy.number;

export function PhoneNumberFold({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const client = useQueryClient();
  const config = usePhoneConfig();
  const twilio = config.data?.twilio;
  const retry = () => { void client.invalidateQueries({ queryKey: qk.phoneConfig() }); };
  let line: string | undefined;
  if (config.data) line = twilio?.configured ? w.connected(twilio.from_number) : w.notConnected;
  else if (config.error) line = phoneRefusal(config.error);
  return (
    <Fold variant="inner" row="calls-number" title={w.title} line={line} open={open} onToggle={onToggle} onRetry={retry}>
      {twilio ? (
        <Twilio
          key={`${twilio.from_number}|${twilio.public_base_url}`}
          configured={twilio.configured}
          sidSaved={twilio.has_account_sid}
          tokenSaved={twilio.has_auth_token}
          saved={{ from: twilio.from_number, address: twilio.public_base_url }}
        />
      ) : (
        config.error !== null && <Refused error={config.error} onRetry={retry} />
      )}
      <TestLine />
      <AnswersNumber />
      <Verified />
    </Fold>
  );
}

/** Saved Twilio as one line with Change; the form when it isn't set up, or to change it. */
function Twilio({ configured, sidSaved, tokenSaved, saved }: { configured: boolean; sidSaved: boolean; tokenSaved: boolean; saved: TwilioSaved }) {
  const [changing, setChanging] = useState(false);
  if (configured && !changing) {
    return (
      <div className={s.summary}>
        <p className={s.summaryText}>{w.summary(saved.from, saved.address)}</p>
        <button type="button" className={c.small} aria-label={w.changeTwilio} onClick={() => { setChanging(true); }}>
          {w.change}
        </button>
      </div>
    );
  }
  return <TwilioForm sidSaved={sidSaved} tokenSaved={tokenSaved} saved={saved} />;
}

function TwilioForm({ sidSaved, tokenSaved, saved }: { sidSaved: boolean; tokenSaved: boolean; saved: TwilioSaved }) {
  const save = useTwilioSave();
  const sid = useRef<SecureFieldHandle>(null);
  const token = useRef<SecureFieldHandle>(null);
  const [from, setFrom] = useState(saved.from);
  const [address, setAddress] = useState(saved.address);
  const fromId = useId();
  const addressId = useId();
  const send = () => {
    if (save.busy) return;
    const patch = twilioPatch(saved, { sid: sid.current?.take() ?? "", token: token.current?.take() ?? "", from, address });
    if (Object.keys(patch).length > 0) void save.run({ action: "set", patch });
  };
  return (
    <fieldset className={c.form}>
      <legend className={s.legend}>{w.twilio}</legend>
      <p className={c.hint}>{w.twilioHint}</p>
      <label className={c.label}>
        <span className={s.nameRow}>
          {w.sid}
          {sidSaved && <span className={c.badgeGood}>{w.savedSecret}</span>}
        </span>
        <SecureField ref={sid} label={w.sid} />
      </label>
      <label className={c.label}>
        <span className={s.nameRow}>
          {w.token}
          {tokenSaved && <span className={c.badgeGood}>{w.savedSecret}</span>}
        </span>
        <SecureField ref={token} label={w.token} />
      </label>
      <label className={c.label} htmlFor={fromId}>
        {w.from}
      </label>
      <input id={fromId} className={s.input} type="tel" autoComplete="off" value={from} onChange={(e) => { setFrom(e.target.value); }} />
      <label className={c.label} htmlFor={addressId}>
        {w.address}
      </label>
      <input id={addressId} className={s.input} type="url" autoComplete="off" value={address} onChange={(e) => { setAddress(e.target.value); }} />
      <p className={c.hint}>{w.addressHint}</p>
      <div className={c.buttons}>
        <button type="button" className={c.primary} aria-disabled={save.busy || undefined} onClick={send}>
          {w.save}
        </button>
      </div>
      <Said outcome={save.outcome} onAgain={save.again} savedWords={w.saved} canAgain={false} />
    </fieldset>
  );
}

function TestLine() {
  const test = useTwilioTest();
  return (
    <div className={c.buttons}>
      <button type="button" className={c.small} aria-disabled={test.busy || undefined} onClick={() => { if (!test.busy) void test.run(); }}>
        {w.test}
      </button>
      {test.result && (
        <p role="status" className={test.result.good ? c.good : c.line}>
          {test.result.words}
        </p>
      )}
    </div>
  );
}

/** Which line answers the number: the phone server's own screening setting (live, no restart). */
function AnswersNumber() {
  const settings = useCallSettings();
  const screening = usePhoneApi(PHONE_PATHS.screening);
  const write = usePhoneWrite();
  const id = useId();
  const lines = settings.data?.bots.filter(hasLine) ?? [];
  if (lines.length === 0 || !screening.data) return null;
  const now = typeof screening.data.inbound_extension === "string" ? screening.data.inbound_extension : "";
  const known = lines.some((b) => b.extension === now);
  return (
    <div className={s.field}>
      <label className={s.fieldName} htmlFor={id}>
        {w.answers}
      </label>
      <select
        id={id}
        className={s.input}
        value={known ? now : ""}
        aria-disabled={write.busy || undefined}
        onChange={(e) => { if (!write.busy && e.target.value) void write.write("POST", PHONE_PATHS.screening, { inbound_extension: e.target.value }); }}
      >
        {!known && (
          <option value="" disabled>
            {w.pickLine}
          </option>
        )}
        {lines.map((b) => (
          <option key={b.extension} value={b.extension}>
            {lineOption(b)}
          </option>
        ))}
      </select>
      {write.error && (
        <p role="alert" className={c.error}>
          {write.error}
        </p>
      )}
    </div>
  );
}

function Verified() {
  const ids = useCallerIds();
  const verify = useVerify();
  const [adding, setAdding] = useState(false);
  const [number, setNumber] = useState("");
  const [name, setName] = useState("");
  const numberId = useId();
  const nameId = useId();
  const step = verify.step;
  const ok = dialable(number);
  const checking = toCheck(step);
  return (
    <div className={c.fold}>
      <h5 className={c.subhead}>{w.verified}</h5>
      <p className={c.hint}>{w.verifiedHint}</p>
      {ids.error && <p className={c.hint}>{phoneRefusal(ids.error)}</p>}
      {ids.data && (
        <ul className={c.list} aria-label={w.verified}>
          {ids.data.caller_ids.map((n) => (
            <li key={n.phone_number} className={c.item}>
              <div className={c.itemText}>
                <span className={c.itemName}>{n.friendly_name || n.phone_number}</span>
                {n.friendly_name && <span className={c.itemSub}>{n.phone_number}</span>}
              </div>
            </li>
          ))}
          {ids.data.caller_ids.length === 0 && <li className={c.hint}>{w.noVerified}</li>}
        </ul>
      )}
      {!adding ? (
        <div className={c.buttons}>
          <button type="button" className={c.small} onClick={() => { setAdding(true); }}>
            {w.add}
          </button>
        </div>
      ) : (
        <fieldset className={c.form}>
          <legend className={s.legend}>{w.add}</legend>
          <label className={c.label} htmlFor={numberId}>
            {w.number}
          </label>
          <input id={numberId} className={s.input} type="tel" autoComplete="off" value={number} onChange={(e) => { setNumber(e.target.value); }} />
          <p className={c.hint}>{w.numberHint}</p>
          <label className={c.label} htmlFor={nameId}>
            {w.name}
          </label>
          <input id={nameId} className={s.input} type="text" autoComplete="off" value={name} onChange={(e) => { setName(e.target.value); }} />
          <div className={c.buttons}>
            <button
              type="button"
              className={c.small}
              aria-disabled={step.kind === "busy" || !ok || undefined}
              onClick={() => { if (step.kind !== "busy" && ok) void verify.start(number.trim(), name.trim()); }}
            >
              {w.verify}
            </button>
            <button
              type="button"
              className={c.quiet}
              onClick={() => {
                setAdding(false);
                verify.reset();
              }}
            >
              {copy.cancel}
            </button>
          </div>
          {checking && (
            <>
              <p role="status" className={c.line}>
                {step.kind === "notYet" ? w.notYet(checking.number) : w.calling(checking.number)}
              </p>
              <p className={s.code}>{checking.code}</p>
              <div className={c.buttons}>
                <button type="button" className={c.small} onClick={() => { void verify.check(checking.number, checking.code); }}>
                  {w.check}
                </button>
              </div>
            </>
          )}
          {step.kind === "verified" && (
            <p role="status" className={c.good}>
              {w.isVerified(step.number)}
            </p>
          )}
          {step.kind === "failed" && (
            <p role="alert" className={c.error}>
              {step.why}
            </p>
          )}
        </fieldset>
      )}
    </div>
  );
}
